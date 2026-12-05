import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { Camera, Lock, ShieldCheck } from "lucide-react";
import {
  UNLOCK_SECRET_EVENT,
  verifyUnlockInput,
  isUnlockOnLegacyAnchor,
  hasNoUnlockValue,
} from "@/app/auth/unlock-secret";
import { unlockLastContactByEudi } from "@/app/auth/security-lock";
import { clearDeviceLock, getDeviceLock } from "@/app/auth/device-lock";
import { eudiProofFingerprint, isSelfEudiProofValue } from "@/app/auth/eudi-recovery";
import { useFocusTrap } from "@/app/hooks/use-focus-trap";
import Button from "./Button";
import TextField from "./TextField";
import LockEmergencyPanel, {
  LockEmergencyButton,
  LOCK_EMERGENCY_TITLE_ID,
} from "./LockEmergencyPanel";
import { writeLocal, localKey } from "@/app/lib/local-store";

/** 5356cr: the camera and code reader load only on „QR-Code scannen" — this screen is in the start chain. */
const RecoveryKeyScanner = lazy(() => import("./RecoveryKeyScanner"));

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
 *  • `device-removed` (1029) — dieses Gerät wurde aus dem Konto entfernt. Legt
 *    die App wirklich still: kein Netz, keine Erinnerung, keine Funktion
 *    (`device-lock.ts`). Aufgehoben über `clearDeviceLock()`.
 *  • `device-suspended` (1159) — ein anderes eigenes Gerät hat dieses hier aus
 *    der Ferne stillgelegt. Legt die App genauso still, aber das Gerät BLEIBT im
 *    Konto: es ist zugemacht, nicht hinausgeworfen.
 *
 * ── Die vierte Sperre geht als EINZIGE nicht über das Entsperr-Geheimnis ─────
 * Aras (1108h): „Solche Entsperrung solle dann nur mit EUDI gehen, das wars
 * dann." Bei `device-suspended` wird darum der EUDI-Nachweis verlangt und rein
 * lokal gegen den Fingerabdruck verglichen, der im Riegel liegt
 * (`device-suspension.ts`). Genau eine Tür: `verifyUnlockInput()` läuft hier
 * nicht, auch nicht als Rückfallweg, und den alten Konto-Anker fragt sie
 * ebenfalls nie. Der Vergleich ist asynchron (SHA-256) — deshalb ist `tryUnlock`
 * unten async.
 *
 * Der Notfall-Knopf steht in ALLEN Fällen da — und er ist **reine Information**
 * (0 App Module.md 0.27): Nummern und Links, sonst nichts. Kein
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
export type AccountLockVariant = "self" | "stale-contact" | "device-removed" | "device-suspended";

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

export const SELF_LOCK_KEY = localKey("aregoland_self_lock", {
  stays: "device",
  why: "Die manuelle Selbst-Sperre sperrt nur dieses Gerät.",
});

export function setSelfLock(): void {
  writeLocal(SELF_LOCK_KEY, new Date().toISOString());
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

  /**
   * 1159: Die Fern-Stilllegung geht NICHT über das Entsperr-Geheimnis, sondern
   * allein über den EUDI-Nachweis (Aras 1108h). Alles, was unten am
   * Entsperr-Geheimnis hängt — Rückfall auf den Konto-Anker, die
   * Feld-Beschriftung, die Wahrheits-Zeile —, gilt für diese Sperre nicht.
   */
  const isSuspension = variant === "device-suspended";
  /**
   * 5356cr: a suspension issued with the account's recovery key (its flag
   * carried the key's record, `kdf`) opens with the 7 words or the key's QR
   * code — field, hint, truth line and the scan button say so. A flag from
   * before (EUDI proof, no `kdf`) keeps its texts and its comparison.
   */
  const [keyLock] = useState(() => isSuspension && !!getDeviceLock()?.kdf);
  const [scanning, setScanning] = useState(false);

  // Nur Titel/Text/Hinweis unterscheiden sich — Eingabe, Fehler und Notfall-Knopf
  // sind bei allen vier Sperren dieselben. Der VERGLEICH unterscheidet sich seit
  // 1159 bei einer davon (siehe `isSuspension` unten).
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
        : variant === "device-suspended"
          ? {
              title: t('settings.deviceSuspendedLockedTitle'),
              body: t('settings.deviceSuspendedLockedBody'),
              hint: keyLock ? t('settings.deviceSuspendedKeyHint') : t('settings.deviceSuspendedLockedHint'),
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
  // 1261: Und der dritte Zustand — hier liegt gar kein öffnender Wert. Er MUSS
  // im selben Nachzug hängen wie `legacyOnly`: gleicht ein Geschwister-Gerät das
  // Geheimnis ab, während dieser Bildschirm steht, ist die Sackgasse vorbei —
  // eine stehengebliebene Zeile wäre dann wieder eine falsche (S7).
  const [noUnlockValue, setNoUnlockValue] = useState(() => hasNoUnlockValue());
  // Ein eigenes Gerät kann das Geheimnis abgleichen, WÄHREND dieser Bildschirm
  // steht (bei der Selbst- und der Tage-Sperre läuft das Netz weiter). Ohne das
  // hier bliebe die Beschriftung auf dem alten Wert stehen, während die Prüfung
  // schon den neuen verlangt — der Mensch tippt dann brav das Falsche ab.
  useEffect(() => {
    const sync = () => {
      setLegacyOnly(isUnlockOnLegacyAnchor());
      setNoUnlockValue(hasNoUnlockValue());
    };
    window.addEventListener(UNLOCK_SECRET_EVENT, sync);
    return () => window.removeEventListener(UNLOCK_SECRET_EVENT, sync);
  }, []);
  const fieldLabel = isSuspension
    ? (keyLock ? t('settings.deviceSuspendedKeyLabel') : t('settings.eudiProofLabel'))
    : legacyOnly
      ? t('settings.accountLockedHashLabel')
      : t('settings.unlockSecretLabel');

  // Der Vergleich der Stilllegung rechnet einen SHA-256 — winzig, aber async.
  // Solange er läuft, darf der Knopf nicht doppelt feuern.
  const [checking, setChecking] = useState(false);

  /**
   * 1159: Aufsperren einer Fern-Stilllegung. Rein lokal, ohne Netz und ohne
   * Server: verglichen wird der getippte EUDI-Nachweis gegen den Fingerabdruck,
   * den das signierte Flag mitgebracht hat und der neben dem Riegel liegt.
   *
   * Fehlt der Fingerabdruck, gilt das Gerät gar nicht erst als gesperrt
   * (`getDeviceLock()` wirft einen solchen Eintrag weg) — dieser Bildschirm
   * stünde dann nicht. Der Zweig hier ist nur die zweite Absicherung: lieber
   * eine Fehlermeldung als ein Vergleich gegen `undefined`.
   */
  const tryUnlockSuspension = async (given?: string): Promise<void> => {
    const lock = getDeviceLock();
    const expected = lock?.proofFingerprint;
    if (!expected) {
      setError(t('settings.deviceSuspendedNoFingerprint'));
      return;
    }
    const typed = (given ?? input).trim();
    if (!typed) {
      // A scanned code that is no text (another kind of code) is simply not the key.
      if (given !== undefined) setError(t('settings.unlockMismatch'));
      return;
    }
    setChecking(true);
    try {
      // `device-suspension` zur LAUFZEIT holen, nicht als fester Import: es zieht
      // über `account-devices` die Abgleich-Schicht (`sync-engine`) mit, und
      // dieser Bildschirm liegt in der Boot-Kette — dieselbe Trennung, aus der
      // `unlock-secret-sync.ts` neben `unlock-secret.ts` steht. Hier ist es
      // gratis: der Aufsperr-Weg läuft ohnehin erst auf einen Tastendruck hin.
      const { markSuspensionLifted, clearOwnSuspensionFlag } =
        await import("@/app/auth/device-suspension");
      // Quelle `self` = die abtippbare Selbstauskunft der Testphase; sie
      // vereinheitlicht Groß/klein, Leerzeichen und Bindestriche. Sieht der
      // Wert NICHT danach aus, kommt er vermutlich aus einer Wallet und wird
      // unverändert genommen — beide Fingerabdrücke werden geprüft, damit die
      // Quelle niemanden aussperrt, der seinen Wert richtig abgetippt hat.
      let hit = false;
      if (lock?.kdf) {
        // 5356o: a recovery key (7 words or the QR text) — the key pair is
        // derived from what is typed under the account's record and its
        // fingerprint compared. A misread word or code simply does not match.
        const { openRecoveryKey } = await import("@/app/lib/crypto/recovery-key");
        try {
          hit = (await openRecoveryKey(typed, lock.kdf)).fingerprint === expected;
        } catch {
          hit = false;
        }
      } else {
        const candidates = isSelfEudiProofValue(typed)
          ? ([{ source: "self", value: typed }] as const)
          : ([{ source: "wallet", value: typed }, { source: "self", value: typed }] as const);
        for (const proof of candidates) {
          if (await eudiProofFingerprint(proof) === expected) { hit = true; break; }
        }
      }
      if (!hit) {
        setError(t('settings.unlockMismatch'));
        return;
      }
      // Reihenfolge: erst merken, dass DIESE Stilllegung erledigt ist, dann den
      // Riegel öffnen. Andersherum liefe das Gerät in der Lücke dazwischen beim
      // nächsten Kontakt in dasselbe, noch liegende Flag und schlösse sich
      // sofort wieder zu.
      markSuspensionLifted(lock?.issuedAt ?? "");
      clearDeviceLock();
      // Erst jetzt geht das Netz wieder — reines Bemühen, den Briefkasten
      // aufzuräumen. Das Aufsperren hängt nicht daran.
      void clearOwnSuspensionFlag();
      onUnlock();
    } catch {
      setError(t('settings.unlockMismatch'));
    } finally {
      setChecking(false);
    }
  };

  const tryUnlock = () => {
    if (isSuspension) { void tryUnlockSuspension(); return; }
    // 1261: dieselbe EINE Bedingung wie die Zeile über dem Feld und wie der
    // Sperrbildschirm — ausgeschrieben lief sie schon einmal auseinander.
    if (hasNoUnlockValue()) {
      // Die Sackgasse: hier liegt gar kein Wert, gegen den dieses Feld je
      // aufginge. Der Text sagt seit 1195 auch, was der Mensch dann noch tun
      // kann — App-Daten im Betriebssystem löschen und neu einrichten. Das ist
      // eine AUSKUNFT, kein Angebot: einen eigenen Lösch-Knopf bekommt die
      // Sperre bewusst nicht (Aras 1131s — wer sein Gerät in der Hand hält,
      // räumt die App ohnehin über sein System auf; ein zweiter Weg zum selben
      // Ziel wäre Verdopplung, und er müsste hier durch den Riegel).
      setError(t('settings.accountLockedNoHash'));
      return;
    }
    if (!verifyUnlockInput(input)) {
      setError(t('settings.unlockMismatch'));
      return;
    }
    if (variant === "stale-contact") unlockLastContactByEudi();
    else if (variant === "device-removed") {
      // 2941e: `clearDeviceLock` merkt den aufgesperrten Widerruf als erledigt,
      // bevor der Riegel fällt — sonst schlösse das noch liegende Flag das Gerät
      // beim nächsten Kontakt wieder zu. Danach, mit offenem Netz, wird das Flag
      // im Briefkasten weggeräumt: reines Bemühen, zur Laufzeit geholt wie bei
      // der Stilllegung (das Modul zieht die Abgleich-Schicht mit).
      clearDeviceLock();
      void import("@/app/auth/device-revocation")
        .then((m) => m.clearOwnRevocationFlag())
        .catch(() => {});
    }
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
      // 1043a: `inset-gate` (1966af: Sperre deckt auch den Hinweis) + eigene Rollfläche statt `fixed inset-0` mit
      // Zentrierung am Container. Das Feld hier steht beim Öffnen scharf
      // (`autoFocus`), die Tastatur ist also sofort oben — und sie verkleinert
      // die Layout-Fläche nicht. Zentriert wird in einer INNEREN Hülle mit
      // `min-h-full`, damit eine zu hohe Karte rollt statt oben abzureißen.
      className={`inset-gate ${zClass} bg-background overflow-y-auto focus:outline-none`}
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
            {/* 1159: Die Stilllegung hat ihre eigene Wahrheits-Zeile. Weder
                `unlockTruthOwn` noch `…Legacy` passt: hier öffnet weder das
                Entsperr-Geheimnis noch der Konto-Anker, sondern der EUDI-
                Nachweis — und bis zum echten Wallet-Bind ist auch der nur ein
                lokaler Vergleich, also eine Wissens-Abfrage (S7). */}
            {/* 1261: Und die Sackgasse hat ihre eigene. `…Legacy` stand hier
                mit, weil die Auswahl nur an der halben Bedingung hing: ohne
                Geheimnis ist `legacyOnly` wahr, auch wenn gar kein Anker mehr da
                ist. Der Satz versprach dann, das Gerät sperre „noch mit deinem
                EUDI-Hash" auf und man könne sich „sobald du wieder drin bist"
                eins anlegen — beides falsch, und seit 1195 steht direkt darunter
                das Gegenteil (S7). */}
            {isSuspension
              ? (keyLock ? t('settings.unlockTruthKey') : t('settings.unlockTruthEudi'))
              : noUnlockValue
                ? t('settings.unlockTruthNone')
                : legacyOnly
                  ? t('settings.unlockTruthLegacy')
                  : t('settings.unlockTruthOwn')}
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
          {/* 5356cr (Aras Q1372 A): under the field the app's scanner for the
              key's QR code; a read code is tried at once, like typed words. */}
          {keyLock && (scanning ? (
            <Suspense fallback={null}>
              <RecoveryKeyScanner
                onRead={(raw) => { setScanning(false); void tryUnlockSuspension(raw); }}
                onCancel={() => setScanning(false)}
              />
            </Suspense>
          ) : (
            <Button variant="secondary" block disabled={checking} className="mb-3" onClick={() => { setError(null); setScanning(true); }}>
              <Camera size={16} aria-hidden="true" />
              {t('settings.nestRecoveryOldScan')}
            </Button>
          ))}
          {/* 5356ce: the row wraps — „Wieder in Betrieb nehmen" is wider than half a
              phone. Since 5900 a squeezed label wraps inside its button (0.1.7); with a basis of its own
              content width each button takes the full row when both do not fit,
              instead of the label running past its button's edges. */}
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={tryUnlock}
              disabled={!input.trim() || checking}
              className="grow basis-auto bg-warning hover:bg-warning disabled:bg-warning disabled:opacity-40 focus-visible:ring-warning"
            >
              <ShieldCheck size={14} aria-hidden="true" />{' '}
              {/* 1159: Bei der Stilllegung war nie ein KONTO zu — es war dieses
                  Gerät. „Konto entsperren" behauptete hier etwas anderes, als
                  Titel und Text daneben sagen, und verwischte genau die
                  Unterscheidung, die diese Sperre vom Entfernen trennt. */}
              {isSuspension
                ? t('settings.deviceSuspendedUnlockBtn')
                : t('settings.accountLockedUnlockBtn')}
            </Button>
            <LockEmergencyButton onClick={() => setEmergency(true)} className="grow basis-auto" />
          </div>
        </div>
      )}
      </div>
    </div>
  );
}
