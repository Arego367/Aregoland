import { useState, useEffect, useRef } from "react";
import { useTranslation } from "@/i18n/react";
import { Lock, Fingerprint, Delete, ShieldCheck, ArrowLeft } from "lucide-react";
import {
  isPinEnabled,
  isBiometricEnabled,
  verifyPin,
  verifyBiometric,
  unlockWaitMs,
  PIN_LEGACY_MIN_DIGITS,
  PIN_MIN_DIGITS,
  shortPinHintDue,
} from "@/app/auth/app-lock";
import { showAppToast } from "@/app/lib/app-toast";
import { recoverAppLockByUnlockSecret } from "@/app/auth/app-lock-recovery";
import {
  UNLOCK_SECRET_EVENT,
  isUnlockOnLegacyAnchor,
  hasNoUnlockValue,
} from "@/app/auth/unlock-secret";
import { useFocusTrap } from "@/app/hooks/use-focus-trap";
import Button from "./Button";
import TextField from "./TextField";
import LockEmergencyPanel, {
  LockEmergencyButton,
  LOCK_EMERGENCY_TITLE_ID,
} from "./LockEmergencyPanel";
import InlineError from "./InlineError";
import UnlockWaitLine, { useUnlockWait } from "./UnlockWaitLine";

/**
 * App-Sperre-Bildschirm (Aufgabe 1258 Sub c).
 *
 * Blockiert die App nach Cold-Start, solange eine Sperre aktiv ist. Zeigt
 * Biometrie-Button (sofern eingeschaltet) und ein Ziffern-Pad für die PIN
 * (sofern eingeschaltet). Erfolgreiche Entsperrung ruft `onUnlock()`.
 *
 * Alle sichtbaren Texte und aria-Labels liegen unter i18n `appLock.*`.
 *
 * Der Weg zur Notfall-Hilfe steht in BEIDEN Ansichten — Ziffern-Pad und
 * Wiederherstellung (0 App Module.md 0.27). Er ist reine Information,
 * Nummern und Links; kein zweiter Aufsperr-Weg und kein Schutzversprechen. Wer
 * die PIN vergessen hat, kommt darüber NICHT in die App — er kommt an Nummern,
 * die er sonst suchen müsste. Geöffnet wird die Liste IN dieser Überlagerung
 * (`LockEmergencyPanel`), auf derselben Ebene — die Sperre tritt dabei nicht
 * beiseite und gibt nichts frei.
 *
 * ── Ein Overlay, drei Inhalte ────────────────────────────────────────────────
 * Alle drei Ansichten (Ziffern-Pad, Wiederherstellung, Notfall-Hilfe)
 * teilen sich EIN Vollbild-Element (`inset-gate`); getauscht wird nur, was darin steht.
 * Das ist die Bedingung dafür, dass die Fokus-Falle trägt: sie merkt sich beim
 * Mounten IHREN Container, und der Hook läuft bei einem Ansichts-Wechsel nicht
 * neu. Drei eigene Container (früherer Stand) hätten den Trap auf einem längst
 * abgehängten Element zurückgelassen — er hielte den Tabulator dann nirgends
 * mehr. Gleiche Bauweise wie `AccountLockedModal` und `SecurityGateScreen`
 * (0 App Module.md 0.1.51).
 */
interface Props {
  onUnlock: () => void;
  /**
   * 3375bj — the same lock asked on demand in front of one place („Weitere
   * Anliegen", 0.1.104): its own title and line, and a way back. Without
   * them it is the app's lock at start, which has no way back.
   */
  title?: string;
  subtitle?: string;
  onCancel?: () => void;
}

export default function LockScreen({ onUnlock, title, subtitle, onCancel }: Props) {
  const { t } = useTranslation();
  const pinEnabled = isPinEnabled();
  const bioEnabled = isBiometricEnabled();
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const bioAutoTried = useRef(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  // Sperr-Integrität + EAA (Aufgabe 1036): Das Overlay deckt die App optisch zu,
  // die App darunter bleibt aber im DOM. `aria-modal` sagt nur der Sprachausgabe,
  // was sie überspringen soll — den Tabulator hält es nicht auf. Ohne Trap lief
  // der Fokus vom Ziffern-Pad weiter in die gesperrte App: gemessen wanderte er
  // nach der letzten Zeile des Pads auf einen Knopf HINTER der Sperre. Wer mit
  // der Tastatur arbeitet, bediente damit weiter, was die Sperre zuhält — die
  // Sperre war ein Vorhang. Derselbe Trap sichert `AccountLockedModal` und
  // `SecurityGateScreen`.
  //
  // Steht VOR dem Biometrie-Effekt, damit der Fokus im ersten Durchgang auf den
  // noch bedienbaren Biometrie-Knopf fällt (der Auto-Versuch stellt ihn danach
  // kurz auf `disabled`; der Trap holt den Fokus beim nächsten Tab zurück).
  useFocusTrap(dialogRef);

  // Aufgabe 316b: Wiederherstellungs-Pfad für Aussperrer (PIN vergessen, keine
  // Biometrie). Seit 1077 hebt der Entsperr-Wert dieses Geräts die Sperre auf —
  // rein lokal geprüft, ohne Server (`app-lock-recovery.ts`). Darum auch kein
  // „wird geprüft"-Zustand mehr: es gibt nichts abzuwarten.
  const [recovery, setRecovery] = useState(false);
  const [recoveryInput, setRecoveryInput] = useState("");
  const [recoveryError, setRecoveryError] = useState<string | null>(null);

  // 1061/1077: Womit dieses Gerät aufsperrt — sein eigenes Entsperr-Geheimnis
  // oder (Übergang) noch der Konto-Anker. Daran hängen zwei Dinge: die
  // Beschriftung des Feldes, sonst tippt der Mensch brav den falschen Wert ab,
  // und die Zeile darüber, die sagt, wie weit dieses Schloss wirklich trägt.
  // Gleiche Mechanik wie im `AccountLockedModal`.
  const [legacyOnly, setLegacyOnly] = useState(() => isUnlockOnLegacyAnchor());
  // 1261: Der dritte Zustand — hier liegt gar kein öffnender Wert (die Sackgasse
  // aus `app-lock-recovery.ts`). Er hängt am SELBEN Nachzug wie `legacyOnly`:
  // gleicht ein Geschwister-Gerät das Geheimnis ab, während dieser Bildschirm
  // steht, ist die Sackgasse vorbei — eine stehengebliebene Zeile wäre dann
  // wieder eine falsche (S7).
  const [noUnlockValue, setNoUnlockValue] = useState(() => hasNoUnlockValue());
  // Ein eigenes Gerät kann das Geheimnis abgleichen, WÄHREND dieser Bildschirm
  // steht — die App bootet unter dem Overlay normal weiter. Ohne das hier bliebe
  // die Beschriftung auf dem alten Wert stehen, während die Prüfung schon den
  // neuen verlangt.
  useEffect(() => {
    const sync = () => {
      setLegacyOnly(isUnlockOnLegacyAnchor());
      setNoUnlockValue(hasNoUnlockValue());
    };
    window.addEventListener(UNLOCK_SECRET_EVENT, sync);
    return () => window.removeEventListener(UNLOCK_SECRET_EVENT, sync);
  }, []);
  const fieldLabel = legacyOnly
    ? t("settings.accountLockedHashLabel")
    : t("settings.unlockSecretLabel");

  // Notfall-Hilfe (0.27). Liegt neben `recovery`, weil beide dasselbe tun: den
  // Inhalt dieser Überlagerung tauschen. Der PIN-Stand bleibt dabei stehen —
  // die Sperre wird nicht abgebaut, nur anders bemalt.
  const [emergency, setEmergency] = useState(false);

  const tryBiometric = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const ok = await verifyBiometric();
    setBusy(false);
    if (ok) {
      onUnlock();
    } else {
      setError(t("appLock.biometricFailed"));
    }
  };

  useEffect(() => {
    if (bioEnabled && !bioAutoTried.current) {
      bioAutoTried.current = true;
      tryBiometric();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 2941j: after too many failures a wait stands (app-lock.ts). 6582: its line
  // counts down for as long as it lasts, also when this screen opens within it.
  const [tries, setTries] = useState(0);
  const waitSeconds = useUnlockWait(tries);
  const waitLine = waitSeconds > 0 ? <UnlockWaitLine seconds={waitSeconds} tries={tries} /> : null;

  const submitPin = async (candidate: string) => {
    if (busy) return;
    if (unlockWaitMs() > 0) {
      setError(null);
      setTries((n) => n + 1);
      setPin("");
      return;
    }
    setBusy(true);
    setError(null);
    const ok = await verifyPin(candidate);
    setBusy(false);
    if (ok) {
      // 2941: a PIN from before the 6-digit rule keeps working — once, the
      // person is pointed to change it. Led to where it is done (0.1.20).
      if (shortPinHintDue(candidate)) {
        showAppToast({
          text: t("appLock.shortPinHint", { min: PIN_MIN_DIGITS }),
          type: "info",
          durationMs: 10_000,
          onClick: () => window.dispatchEvent(new Event("aregoland-open-security")),
        });
      }
      onUnlock();
    } else {
      setError(unlockWaitMs() > 0 ? null : t("appLock.wrongPin"));
      setTries((n) => n + 1);
      setPin("");
    }
  };

  const appendDigit = (d: string) => {
    if (busy) return;
    setError(null);
    setPin((cur) => {
      const next = (cur + d).slice(0, 12);
      return next;
    });
  };

  const removeDigit = () => {
    if (busy) return;
    setError(null);
    setPin((cur) => cur.slice(0, -1));
  };

  const onPinSubmit = () => {
    if (pin.length < PIN_LEGACY_MIN_DIGITS) {
      setError(t("appLock.pinTooShort", { count: PIN_LEGACY_MIN_DIGITS }));
      return;
    }
    void submitPin(pin);
  };

  const submitRecovery = () => {
    if (!recoveryInput.trim()) return;
    const result = recoverAppLockByUnlockSecret(recoveryInput);
    if (result === "ok") {
      onUnlock();
      return;
    }
    // `no_value` ist kein Tippfehler, sondern eine Sackgasse: hier liegt gar kein
    // Wert, der aufsperrt. „Stimmt nicht, versuch's nochmal" wäre da eine
    // Endlosschleife statt einer Auskunft. Seit 1195 nennt der Text auch den
    // einen Weg, der von hier aus noch offen steht (App-Daten im Betriebssystem
    // löschen, neu einrichten) — ein „geht nicht" ohne Grund und ohne Ausweg ist
    // keine Antwort (P14). Ein Knopf dafür kommt NICHT in die Sperre: den Weg
    // hat der Mensch ohnehin, und die Sperre gibt weiterhin nichts frei.
    setRecoveryError(
      result === "no_value"
        ? t("settings.accountLockedNoHash")
        : unlockWaitMs() > 0
          ? null
          : t("settings.unlockMismatch"),
    );
    setTries((n) => n + 1);
  };

  const openRecovery = () => {
    setRecovery(true);
    setRecoveryInput("");
    setRecoveryError(null);
  };

  const closeRecovery = () => {
    setRecovery(false);
    setRecoveryInput("");
    setRecoveryError(null);
  };

  const digits = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

  // Ein Overlay für alle drei Ansichten (siehe Kopf): gleiche Ebene (`z-[80]`),
  // gleiche Vollbild-Fläche, gleiche Fokus-Falle. Die Notfall-Hilfe deckt die
  // Sperre nicht ab, sie IST die Sperre; zurück führt der Knopf im Panel auf die
  // Ansicht, aus der sie geöffnet wurde (PIN-Pad oder Wiederherstellung, beide
  // Zustände stehen noch). Beschriftet wird der Dialog von der Überschrift, die
  // gerade wirklich im DOM steht — sonst zeigt `aria-labelledby` ins Leere.
  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      // 1043a: `inset-gate` (1966af: Sperre deckt auch den Hinweis) + eigene Rollfläche statt `fixed inset-0` mit
      // Zentrierung am Container. Hier wird getippt (der Entsperr-Wert bei der
      // Wiederherstellung), und die Bildschirm-Tastatur verkleinert die
      // Layout-Fläche nicht — ohne das läge das Feld dahinter. Zentriert wird in
      // einer INNEREN Hülle mit `min-h-full`: passt die Karte in den sichtbaren
      // Streifen, steht sie mittig wie vorher; ist sie höher, wächst die Hülle
      // und die Fläche rollt. Zentrieren am Roll-Container selbst würde die
      // Karte stattdessen oben abschneiden, und dorthin käme man nicht mehr.
      className="inset-gate z-[80] bg-background overflow-y-auto focus:outline-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby={
        emergency
          ? LOCK_EMERGENCY_TITLE_ID
          : recovery
            ? "app-lock-recovery-title"
            : "app-lock-title"
      }
    >
      <div className="min-h-full flex items-center justify-center safe-area">
      {emergency ? (
        <LockEmergencyPanel onBack={() => setEmergency(false)} />
      ) : recovery ? (
        <div className="bg-background border border-line rounded-2xl p-6 w-full max-w-sm shadow-2xl">
          <div className="flex flex-col items-center text-center mb-5">
            <div className="bg-accent-soft p-3 rounded-2xl text-accent mb-3" aria-hidden="true">
              <ShieldCheck size={26} />
            </div>
            <h2 id="app-lock-recovery-title" className="text-lg font-bold text-fg">
              {t("appLock.recoveryTitle")}
            </h2>
            <p className="text-sm text-fg-muted mt-1">
              {t("appLock.recoveryBody")}
            </p>
            {/* 1077: dieselbe Wahrheits-Zeile wie am `AccountLockedModal`. Sie MUSS
                am Zustand dieses Geräts hängen — mit eigenem Entsperr-Geheimnis
                kommen wir hier tatsächlich nicht rein; solange das Gerät noch auf
                dem Konto-Anker läuft, kennt der Server den öffnenden Wert, und
                derselbe Satz wäre eine Lüge (S7). */}
            {/* 1261: Und die Sackgasse ihre eigene. Die Auswahl hing nur an der
                halben Bedingung — ohne Geheimnis ist `legacyOnly` wahr, auch
                wenn gar kein Anker mehr da ist; dort stand dann „sperrt noch mit
                deinem EUDI-Hash auf" über einer Meldung, die das Gegenteil sagt.
                Die dritte Fassung verspricht keine Rückkehr und erklärt den Weg
                hinaus nicht noch einmal: der gehört der Meldung am Feld. */}
            <p className="text-xs text-fg-muted mt-2 leading-relaxed">
              {noUnlockValue
                ? t("settings.unlockTruthNone")
                : legacyOnly
                  ? t("settings.unlockTruthLegacy")
                  : t("settings.unlockTruthOwn")}
            </p>
          </div>

          {/* Eingabefeld (0.1.37) statt eines rohen Feldes samt eigener Beschriftung
              und eigener Fehlerzeile — beides gehört dem Baustein. `autoComplete`
              und `spellCheck` reisen mit: ohne sie korrigiert die Tastatur dem
              Nutzer den Wert kaputt. Die Beschriftung ist die einzige Stelle, die
              den verlangten Wert benennt — der Fließtext darüber tut es bewusst
              nicht, weil er auf einem Bestandsgerät den anderen meinen würde. */}
          <TextField
            id="app-lock-recovery-input"
            label={fieldLabel}
            value={recoveryInput}
            onChange={(v) => {
              setRecoveryInput(v);
              setRecoveryError(null);
            }}
            error={recoveryError ?? undefined}
            charwise
            autoComplete="off"
            spellCheck={false}
            className="mb-3"
          />
          {/* The brake counts for this value too; in the dead end no wait leads anywhere. */}
          <InlineError className="mb-3">{!recoveryError && !noUnlockValue && waitLine}</InlineError>

          <Button
            onClick={submitRecovery}
            disabled={!recoveryInput.trim()}
            block
          >
            <ShieldCheck size={18} aria-hidden="true" />
            <span>{t("appLock.recoverySubmit")}</span>
          </Button>

          <Button
            variant="ghost"
            onClick={closeRecovery}
            data-device-back
            block
            className="mt-2"
          >
            <ArrowLeft size={18} aria-hidden="true" />
            <span>{t("appLock.recoveryBack")}</span>
          </Button>

          {/* Auch hier, nicht nur im Ziffern-Pad: die Info-Fläche steht in jeder
              Ansicht gleich. Sie je nach Ansicht anders zu bauen wäre
              Unterschied ohne Gewinn (0.27). */}
          <LockEmergencyButton onClick={() => setEmergency(true)} block className="mt-2" />
        </div>
      ) : (
        <div className="bg-background border border-line rounded-2xl p-6 w-full max-w-sm shadow-2xl">
          <div className="flex flex-col items-center text-center mb-6">
            <div className="bg-accent-soft p-3 rounded-2xl text-accent mb-3" aria-hidden="true">
              <Lock size={26} />
            </div>
            <h2 id="app-lock-title" className="text-lg font-bold text-fg">
              {title ?? t("appLock.title")}
            </h2>
            <p className="text-sm text-fg-muted mt-1">
              {subtitle ?? t("appLock.subtitle")}
            </p>
          </div>

          {bioEnabled && (
            <Button
              onClick={tryBiometric}
              disabled={busy}
              block
              className="mb-4"
              aria-label={t("appLock.unlockBiometric")}
            >
              <Fingerprint size={20} aria-hidden="true" />
              <span>{t("appLock.unlockBiometric")}</span>
            </Button>
          )}

          {pinEnabled && (
            <>
              {bioEnabled && (
                <div className="my-3 text-center text-xs text-fg-muted">{t("appLock.orEnterPin")}</div>
              )}
              <div
                className="flex justify-center gap-2 mb-3"
                role="status"
                aria-live="polite"
                aria-label={t("appLock.pinInputAria", { count: pin.length })}
              >
                {Array.from({ length: Math.max(pin.length, PIN_LEGACY_MIN_DIGITS) }).map((_, i) => (
                  <span
                    key={i}
                    className={`w-3 h-3 rounded-full ${i < pin.length ? "bg-accent" : "bg-surface-2"}`}
                    aria-hidden="true"
                  />
                ))}
              </div>

              <div className="grid grid-cols-3 gap-2">
                {digits.map((d) => (
                  <Button
                    key={d}
                    variant="secondary"
                    size="lg"
                    onClick={() => appendDigit(d)}
                    disabled={busy}
                    className="text-xl"
                    aria-label={t("appLock.digitAria", { digit: d })}
                  >
                    {d}
                  </Button>
                ))}
                <div />
                <Button
                  variant="secondary"
                  size="lg"
                  onClick={() => appendDigit("0")}
                  disabled={busy}
                  className="text-xl"
                  aria-label={t("appLock.digitAria", { digit: "0" })}
                >
                  0
                </Button>
                {/* Traegt nur ein Symbol und bleibt trotzdem KEIN `size="icon"`:
                    die Taste sitzt in einem 3-spaltigen Feld neben zehn Ziffern-
                    Tasten derselben Groesse und fuellt ihre Zelle. Ein fester
                    runder 44er waere hier kleiner als seine Nachbarn und faende
                    sich schlechter — das Tap-Ziel ist ueber die Zelle ohnehin
                    weit ueber 44. */}
                <Button
                  variant="secondary"
                  size="lg"
                  onClick={removeDigit}
                  disabled={busy || pin.length === 0}
                  aria-label={t("appLock.deleteDigitAria")}
                >
                  <Delete size={20} aria-hidden="true" />
                </Button>
              </div>

              <Button
                onClick={onPinSubmit}
                disabled={busy || pin.length < PIN_LEGACY_MIN_DIGITS}
                block
                className="mt-4"
              >
                {t("appLock.unlock")}
              </Button>
            </>
          )}

          {/* Ansage-Bereich steht vorher schon da (0.1.64): die Absage kommt nach dem
              Entsperr-Versuch — sonst bliebe sie beim Erscheinen stumm. */}
          <InlineError className="mt-4">{error || (pinEnabled && waitLine)}</InlineError>

          <Button
            variant="ghost"
            size="sm"
            onClick={openRecovery}
            disabled={busy}
            block
            className="mt-4 text-fg-muted"
          >
            {t("appLock.lockedOut")}
          </Button>

          <LockEmergencyButton onClick={() => setEmergency(true)} block className="mt-2" />
          {onCancel && (
            <Button variant="secondary" onClick={onCancel} block className="mt-2">
              {t("common.cancel")}
            </Button>
          )}
        </div>
      )}
      </div>
    </div>
  );
}
