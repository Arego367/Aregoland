import { useEffect, useRef, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { Lock, ShieldCheck } from "lucide-react";
import {
  UNLOCK_SECRET_EVENT,
  verifyUnlockInput,
  isUnlockOnLegacyAnchor,
} from "@/app/auth/unlock-secret";
import { getEudiHash } from "@/app/auth/identity";
import { unlockLastContactByEudi } from "@/app/auth/security-lock";
import { clearDeviceLock } from "@/app/auth/device-lock";
import { useFocusTrap } from "@/app/hooks/use-focus-trap";
import Button from "./Button";
import TextField from "./TextField";
import LockEmergencyPanel, {
  LockEmergencyButton,
  LOCK_EMERGENCY_TITLE_ID,
} from "./LockEmergencyPanel";

/**
 * Aufsperren mit dem Entsperr-Geheimnis (Aufgabe 1070 Sub f; 585ah: Trigger neu
 * in SecuritySettingsTab → „Gerät jetzt sperren"; 1061: nicht mehr der
 * eudi_hash).
 *
 * Blockiert die ganze App, bis der Nutzer den Wert eingibt. Geprüft wird über
 * `verifyUnlockInput()` — gegen das Entsperr-Geheimnis, das der Server nie zu
 * sehen bekommt (`auth/unlock-secret.ts`). Nichts wird gesendet, es gibt keine
 * Fern-Sperre und kein Fern-Löschen. Auf einem Gerät, auf dem noch nie eine
 * Sperre eingeschaltet wurde, liegt noch kein Geheimnis; dort öffnet der alte
 * Anker (`eudi_hash`) weiter, damit sich niemand aussperrt — der Hinweis-Text
 * sagt dann auch genau das.
 *
 * Drei Sperren nutzen denselben Weg (1011c, 1029) — deshalb die `variant`:
 *  • `self` (Vorgabe) — der Notknopf „Gerät jetzt sperren", ausgelöst über das
 *    `aregoland_self_lock`-Flag.
 *  • `stale-contact` — die eskalierte Tage-Sperre: das Gerät hatte zu lange
 *    keinen Kontakt, und der Nutzer hat eingestellt, dass sie sich NICHT von
 *    selbst öffnen soll. Aufgehoben wird sie über `unlockLastContactByEudi()`
 *    (Riegel weg + frischer Kontakt-Stempel), nicht über das Selbst-Lock-Flag.
 *  • `device-removed` (1029) — dieses Gerät wurde aus dem Konto entfernt. Als
 *    einzige der drei legt sie die App wirklich still: kein Netz, keine
 *    Erinnerung, keine Funktion (`device-lock.ts`). Aufgehoben über
 *    `clearDeviceLock()`.
 *
 * Der Notfall-Knopf steht in ALLEN Fällen da — und er ist **reine Information**
 * (0 App Modul.md 0.27): Nummern und Links, sonst nichts. Kein
 * Schutzversprechen und kein Rettungsweg. 110 und 112 wählt jedes Handy aus
 * seinem eigenen Sperrbildschirm, ohne PIN, ohne SIM, ohne uns; sein Wert liegt
 * in den sieben Kategorien jenseits des akuten Notrufs (Telefonseelsorge,
 * Nummer gegen Kummer, Hilfetelefon bei Gewalt, Sucht, Cybermobbing), deren
 * Nummern niemand auswendig kennt. Er erspart die Suche — er rettet niemanden,
 * der sonst verloren wäre. Wer ihm mehr zuschreibt — Schutzfunktion,
 * Rettungsweg, „die Bedingung, unter der es diese Sperre überhaupt geben darf" —,
 * verspricht mehr, als er hält. Genau so ein Satz stand hier.
 *
 * Er öffnet die Anlaufstellen IN diesem Overlay (`LockEmergencyPanel`); die
 * Sperre tritt dabei nicht beiseite und gibt nichts frei. Vorher wechselte er
 * auf den Hilfe-Bildschirm — der liegt unter diesem Overlay, wer drückte, sah
 * nichts (1033).
 *
 * Privacy: kein Persistenz-Effekt. Die Sperre wird nach erfolgreicher
 * Bestätigung sofort aufgehoben; Identitätsdaten bleiben unverändert lokal.
 */
export type AccountLockVariant = "self" | "stale-contact" | "device-removed";

interface Props {
  /** Welche Sperre steht. Vorgabe: der manuelle Selbst-Lock. */
  variant?: AccountLockVariant;
  /**
   * Stapel-Ebene des Overlays. Vorgabe `z-[70]` (unter PIN-Sperre und
   * Sicherheits-Gate). Die Geräte-Sperre (1029) liegt bewusst darüber: sie ist
   * die einzige, die die App wirklich stilllegt — eine PIN-Abfrage davor wäre
   * eine Tür vor einer zugemauerten Wand.
   */
  zClass?: string;
  onUnlock: () => void;
}

export const SELF_LOCK_KEY = "aregoland_self_lock";

export function setSelfLock(): void {
  localStorage.setItem(SELF_LOCK_KEY, new Date().toISOString());
}

export function clearSelfLock(): void {
  localStorage.removeItem(SELF_LOCK_KEY);
}

export function isSelfLocked(): boolean {
  return localStorage.getItem(SELF_LOCK_KEY) !== null;
}

export default function AccountLockedModal({
  variant = "self",
  zClass = "z-[70]",
  onUnlock,
}: Props) {
  const { t } = useTranslation();
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [emergency, setEmergency] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  // EAA + Sperr-Integrität (1011c): Das Overlay deckt die App optisch zu, die
  // App darunter bleibt aber im DOM. Ohne Trap wandert der Tabulator dahinter —
  // dann bedient man eine gesperrte App blind weiter, und die Sperre ist nur
  // noch ein Vorhang. Derselbe Trap sichert den `SecurityGateScreen`.
  useFocusTrap(dialogRef);

  // Nur Titel/Text/Hinweis unterscheiden sich — Eingabe, Vergleich, Fehler und
  // Notfall-Knopf sind bei allen drei Sperren dieselben.
  const texts =
    variant === "stale-contact"
      ? {
          title: t('settings.staleContactLockedTitle'),
          body: t('settings.staleContactLockedBody'),
          hint: t('settings.staleContactLockedHint'),
        }
      : variant === "device-removed"
        ? {
            title: t('settings.deviceRemovedLockedTitle'),
            body: t('settings.deviceRemovedLockedBody'),
            hint: t('settings.deviceRemovedLockedHint'),
          }
        : {
            title: t('settings.accountLockedTitle'),
            body: t('settings.accountLockedBody'),
            hint: t('settings.accountLockedHint'),
          };

  // 1061: Womit dieses Gerät aufsperrt. Regelfall ist das Entsperr-Geheimnis;
  // ein Gerät, auf dem noch nie eine Sperre eingeschaltet wurde, hat noch keins
  // und öffnet übergangsweise mit dem alten Anker. Das Feld muss sagen, WELCHER
  // der beiden Werte gemeint ist — sonst tippt der Mensch den falschen.
  const [legacyOnly, setLegacyOnly] = useState(() => isUnlockOnLegacyAnchor());
  // Ein eigenes Gerät kann das Geheimnis abgleichen, WÄHREND dieser Bildschirm
  // steht (bei der Selbst- und der Tage-Sperre läuft das Netz weiter). Ohne das
  // hier bliebe die Beschriftung auf dem alten Wert stehen, während die Prüfung
  // schon den neuen verlangt — der Mensch tippt dann brav das Falsche ab.
  useEffect(() => {
    const sync = () => setLegacyOnly(isUnlockOnLegacyAnchor());
    window.addEventListener(UNLOCK_SECRET_EVENT, sync);
    return () => window.removeEventListener(UNLOCK_SECRET_EVENT, sync);
  }, []);
  const fieldLabel = legacyOnly
    ? t('settings.accountLockedHashLabel')
    : t('settings.unlockSecretLabel');

  const tryUnlock = () => {
    if (legacyOnly && !getEudiHash()) {
      setError(t('settings.accountLockedNoHash'));
      return;
    }
    if (!verifyUnlockInput(input)) {
      setError(t('settings.unlockMismatch'));
      return;
    }
    if (variant === "stale-contact") unlockLastContactByEudi();
    else if (variant === "device-removed") clearDeviceLock();
    else clearSelfLock();
    onUnlock();
  };

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby={emergency ? LOCK_EMERGENCY_TITLE_ID : "account-locked-title"}
      // 1043a: `inset-visible` + eigene Rollfläche statt `fixed inset-0` mit
      // Zentrierung am Container. Das Feld hier steht beim Öffnen scharf
      // (`autoFocus`), die Tastatur ist also sofort oben — und sie verkleinert
      // die Layout-Fläche nicht. Zentriert wird in einer INNEREN Hülle mit
      // `min-h-full`, damit eine zu hohe Karte rollt statt oben abzureißen.
      className={`inset-visible ${zClass} bg-background overflow-y-auto focus:outline-none`}
    >
      <div className="min-h-full flex items-center justify-center safe-area">
      {/* Der Inhalt wird getauscht, das Overlay bleibt stehen (0.27): gleiche
          Ebene, gleiche Fokus-Falle, kein Bildschirm-Wechsel. Die Sperre gibt
          dabei nichts frei — der Riegel liegt weiter, und zurück führt der
          Knopf im Panel. */}
      {emergency ? (
        <LockEmergencyPanel onBack={() => setEmergency(false)} />
      ) : (
        <div className="bg-background border border-warning/30 rounded-2xl p-6 w-full max-w-md shadow-2xl">
          <div className="flex items-center gap-3 mb-4">
            <div className="bg-warning-soft p-2 rounded-lg text-warning">
              <Lock size={22} aria-hidden="true" />
            </div>
            <h2 id="account-locked-title" className="text-lg font-bold text-fg">{texts.title}</h2>
          </div>
          <p className="text-sm text-fg-muted mb-2 leading-relaxed">
            {texts.body}
          </p>
          <p className="text-xs text-fg-muted mb-2 leading-relaxed">
            {texts.hint}
          </p>
          {/* 1061b: Die eine Zeile, die sagt, wie weit das Schloss wirklich
              trägt. Sie MUSS am Zustand dieses Geräts hängen: mit eigenem
              Entsperr-Geheimnis kommen wir hier tatsächlich nicht rein — solange
              das Gerät noch auf dem Konto-Anker läuft, kennt der Server den
              öffnenden Wert, und derselbe Satz wäre eine Lüge (S7). Vorher stand
              der starke Satz unbedingt da. */}
          <p className="text-xs text-fg-muted mb-4 leading-relaxed">
            {legacyOnly ? t('settings.unlockTruthLegacy') : t('settings.unlockTruthOwn')}
          </p>
          {/* Eingabefeld (0.1.37) statt eines rohen Feldes. Das trug `py-2` und blieb
              damit unter dem Tap-Ziel von 44 px; der Baustein bringt es mit. Die
              Fehlerzeile gehört ebenfalls ihm — sie ersetzt die Hilfszeile, hängt
              über `aria-describedby` am Feld und trägt neben der Gefahr-Rolle ein
              Warn-Zeichen, weil Farbe allein die Bedeutung nie trägt (0.3). */}
          <TextField
            ariaLabel={fieldLabel}
            value={input}
            onChange={(v) => { setInput(v); setError(null); }}
            placeholder={fieldLabel}
            error={error ?? undefined}
            charwise
            autoFocus
            className="mb-3"
          />
          <div className="flex gap-2">
            <Button
              onClick={tryUnlock}
              disabled={!input.trim()}
              className="flex-1 bg-warning hover:bg-warning disabled:bg-warning disabled:opacity-40 focus-visible:ring-warning"
            >
              <ShieldCheck size={14} aria-hidden="true" /> {t('settings.accountLockedUnlockBtn')}
            </Button>
            <LockEmergencyButton onClick={() => setEmergency(true)} className="flex-1" />
          </div>
        </div>
      )}
      </div>
    </div>
  );
}
