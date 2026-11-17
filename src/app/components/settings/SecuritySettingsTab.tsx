import { appLocale } from "@/app/lib/clock-format";
import { useState, useEffect, useCallback } from "react";
import {
  Smartphone,
  AlertCircle,
  Lock,
  KeyRound,
  Eye,
  EyeOff,
  ShieldCheck,
  Download,
  Trash2,
  RefreshCw,
} from "lucide-react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import SettingRow from "../SettingRow";
import NoticeBox from "../NoticeBox";
import LiveRegion from "../LiveRegion";
import GuardianLockNotice from "../GuardianLockNotice";
import HelpLink from "../HelpLink";
import DurationInput from "../DurationInput";
import { Group } from "./SettingsGroup";
import ActionRow from "../ActionRow";
import Button from "../Button";
import {
  CenteredAlertDialog,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
  CenteredDialog,
  DialogTitle,
  DialogDescription,
} from "@/app/components/ui/AppDialog";
import TextField from "../TextField";
import { setSelfLock } from "../AccountLockedModal";
import { AppLockSettingsSections } from "./AppLockTab";
import { hasTauriAndroidShell } from "@/app/lib/native/bridge";
import { loadIdentity } from "@/app/auth/identity";
import { deviceKeyProtection, type DeviceKeyProtection } from "@/app/auth/device-key-protection";
import {
  UNLOCK_SECRET_EVENT,
  formatUnlockSecret,
  generateUnlockSecret,
  getUnlockSecret,
  setUnlockSecret,
} from "@/app/auth/unlock-secret";
import { loadFsk } from "@/app/auth/fsk";
import { FSK_REQUIRED } from "@/app/lib/fsk-catalog";
import {
  getSecurityLockSettings,
  setSecurityLockSettings,
  type SecurityLockSettings,
} from "@/app/auth/security-lock";
import {
  areLinksAllowed,
  isLinksLockedByGuardian,
  ALLOW_LINKS_EVENT,
} from "@/app/lib/allow-links";
import { setSelfLinksAllowed } from "@/app/lib/allow-links-sync";
import { showAppToast } from "@/app/lib/app-toast";
import { isLinkSafetyEnabled, LINK_SAFETY_EVENT } from "@/app/lib/link-safety";
import { setLinkSafetyEnabled } from "@/app/lib/link-safety-sync";
import {
  LINK_SAFETY_SOURCES,
  LINK_SAFETY_ESTIMATED_TRANSFER_BYTES,
  LINK_SAFETY_LISTS_EVENT,
  getLinkSafetyStatus,
  downloadLinkSafetyLists,
  deleteLinkSafetyLists,
  cancelLinkSafetyDownload,
  isLinkSafetyStale,
  linkSafetyAgeDays,
  type LinkSafetyStatus,
} from "@/app/lib/link-safety-lists";
import { formatBytes } from "@/app/lib/storage-limit";

/**
 * Sicherheit-Einstellungen (Aufgabe 574e).
 *
 * Eigene Top-Level-Seite (Struktur A, 0 App Module.md 0.1.5) für alle Schlösser
 * — jedes optional, Default AUS, alles rein lokal.
 *
 * Aufgabe 1011b: EIN Ort für das ganze Thema. Die App-Sperre (Biometrie, PIN,
 * automatische Sperre) lag bis dahin unter „App-Einstellungen"
 * (`AppSettingsTab`) und ist jetzt hier eingehängt — dasselbe Thema gehört
 * nicht auf zwei Seiten verteilt. Reihenfolge von gerätenah nach
 * zustandsabhängig:
 *
 *  1. Key notice — where this device's key really lies and what it protects.
 *  2. App-Sperre (`AppLockSettingsSections`): Biometrie, PIN, Untätigkeit.
 *  3. Verbindungs-Sperren: Schalter 1 (kein Internet → gesperrt, 574e),
 *     Schalter 2 (letzter Kontakt zu lange her, 574f).
 *  4. Selbst-Sperre — dieses Gerät jetzt sperren (585ah).
 *  5. Links erlauben / Links auf Gefahren prüfen — anderes Thema (was darf
 *     angezeigt/geprüft werden), steht darum unter den Schlössern.
 *
 * The key notice explains exactly PIN/biometrics, so it stands visibly above
 * them, outside every card.
 *
 * 4944f (Fassung 2): no accordion — four groups (App-Sperre, Ohne Verbindung,
 * Entsperr-Geheimnis with the self-lock as last row, Links), each a head + ONE
 * card, no explanation sentences; the guide behind the help link explains.
 *
 * Der frühere Schalter 4 (Selbstlöschung bei Verlust) ist seit 685
 * Standard-Verhalten ohne Opt-in — Mechanik in `auth/device-revocation.ts`, das
 * Melden „Gerät verloren" sitzt in `CloudDeviceBackupTab`; hier gibt es dazu
 * keine Karte mehr.
 *
 * Abgrenzung innerhalb der Seite: bei der App-Sperre gibt es etwas zu
 * entsperren (PIN/Biometrie); die Verbindungs-Sperren sind rein
 * zustandsabhängig und heben sich von selbst (`SecurityGateScreen`).
 */
const KEY_NOTICE: Record<DeviceKeyProtection, { tone: "accent" | "warning" | "info"; text: string }> = {
  "chip-unlock": { tone: "accent", text: "settings.securityKeyChipUnlock" },
  "chip-locked": { tone: "accent", text: "settings.securityKeyChipLocked" },
  chip: { tone: "accent", text: "settings.securityKeyChip" },
  "keystore-unconfirmed": { tone: "warning", text: "settings.securityKeyUnconfirmed" },
  passkey: { tone: "info", text: "settings.securityKeyPasskey" },
  "software-android": { tone: "warning", text: "settings.securityKeySoftwareAndroid" },
  software: { tone: "warning", text: "settings.securityKeySoftware" },
};

const KEY_NOTICE_ICON = {
  accent: <Smartphone size={16} aria-hidden="true" />,
  warning: <AlertCircle size={16} aria-hidden="true" />,
  info: <KeyRound size={16} aria-hidden="true" />,
};

interface SecuritySettingsTabProps {
  t: (key: string, opts?: Record<string, unknown>) => string;
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

export default function SecuritySettingsTab({
  t,
  onBack,
  onOpenProfile,
  onOpenQRCode,
  onOpenSettings,
  onOpenHelp,
  onOpenSearch,
}: SecuritySettingsTabProps) {
  const [settings, setSettings] = useState<SecurityLockSettings>(() => getSecurityLockSettings());
  const update = (next: SecurityLockSettings) => {
    // 2941j: nur umlegen, was wirklich liegt — sonst zeigte der Schalter eine
    // Sperre, die beim nächsten Start fehlt (oder eine Freiheit, die es nicht gibt).
    if (!setSecurityLockSettings(next)) {
      showAppToast({ text: t("appLock.settingsSaveFailed"), type: "danger" });
      return;
    }
    setSettings(next);
  };

  // ── Eskalation der Tage-Sperre (1011c) ──────────────────────────────────────
  // Wer sie einschaltet, will, dass die Sperre NICHT mehr von selbst aufgeht —
  // sie verlangt dann das Entsperr-Geheimnis. Das ist der einzige Schalter der
  // Seite, mit
  // dem man sich dauerhaft aussperren kann. Er hat darum zwei Bedingungen:
  //
  //  1. FSK 18 (Aras' Entscheidung, Schritt D). Ein Kind hat keine Daten, für
  //     die sich das Risiko lohnt, nie wieder ins eigene Konto zu kommen.
  //     Übergangsregel, solange EUDI noch nicht wirklich verfügbar ist.
  //  2. Nachgewiesener Besitz des Entsperr-Geheimnisses — der Nutzer tippt es
  //     einmal von Hand ein (Dialog unten). Die bloße Anwesenheits-Prüfung
  //     „ein Wert liegt da" schützt NIEMANDEN: die App legt ihn selbst an, jedes
  //     Konto hat also einen, und fast keiner hat ihn abgeschrieben.
  //
  // Bereits eingeschaltet lässt sich der Schalter IMMER wieder ausschalten, auch
  // unter FSK 18 — gesperrt ist nur das Einschalten. Sonst wäre ein späterer
  // FSK-Wechsel eine Falle, aus der man nicht mehr herauskommt.
  const [fskLevel, setFskLevel] = useState<number>(() => loadFsk()?.level ?? 0);
  const eudiEscalationAllowed = fskLevel >= FSK_REQUIRED["security:lock-escalation"];

  // ── Entsperr-Geheimnis (1061) ───────────────────────────────────────────────
  // Der Wert, gegen den dieses Gerät aufsperrt — und den der Server nie zu sehen
  // bekommt. Früher stand hier der `eudi_hash`; der liegt im Klartext beim
  // Server und taugte darum nie als Tür-Öffner.
  //
  // Der Einrichtungs-Dialog hält den Wert bis zum Abtippen NUR im
  // Komponenten-Zustand (`secretDraft`) und schreibt ihn erst beim Bestätigen
  // fest. Wer abbricht, lässt nichts zurück: das Gerät bleibt auf dem
  // Übergangs-Weg, statt gegen einen Wert verriegelt zu sein, den keiner hat.
  const [secretSetup, setSecretSetup] = useState<null | "escalation" | "card">(null);
  // Zwei Schritte: erst ZEIGEN (Gelegenheit, ihn wegzuschreiben), dann abfragen —
  // beim Abfragen steht er NICHT mehr auf dem Schirm. Abschreiben und gleich
  // wieder ablesen wäre kein Nachweis, sondern eine Formalie.
  const [secretSetupStep, setSecretSetupStep] = useState<"show" | "confirm">("show");
  const [secretDraft, setSecretDraft] = useState<string | null>(null);
  const [secretInput, setSecretInput] = useState("");
  const [secretError, setSecretError] = useState<string | null>(null);
  // Anzeige in der Karte — erst auf Knopfdruck, nicht schon beim Öffnen der
  // Seite (Schulter-Mitleser). Wie beim Nest-Nachweis in `NestSection`.
  const [secretRevealed, setSecretRevealed] = useState(false);
  const [ownSecret, setOwnSecret] = useState<string | null>(() => getUnlockSecret());
  // Ein eigenes Gerät kann das Geheimnis abgleichen, während diese Seite offen
  // steht — dann muss hier der neue Wert stehen, nicht der überholte.
  useEffect(() => {
    const sync = () => setOwnSecret(getUnlockSecret());
    window.addEventListener(UNLOCK_SECRET_EVENT, sync);
    return () => window.removeEventListener(UNLOCK_SECRET_EVENT, sync);
  }, []);

  /** Einrichtung öffnen: bestehenden Wert zeigen, sonst einen Vorschlag würfeln. */
  const openSecretSetup = (purpose: "escalation" | "card", fresh = false) => {
    setSecretDraft((!fresh && getUnlockSecret()) || generateUnlockSecret());
    setSecretInput("");
    setSecretError(null);
    setSecretSetupStep("show");
    setSecretSetup(purpose);
  };

  const closeSecretSetup = () => {
    setSecretSetup(null);
    setSecretDraft(null);
    setSecretInput("");
    setSecretError(null);
  };

  const confirmSecretSetup = () => {
    if (!secretDraft) return;
    // Vergleich rein lokal gegen den Vorschlag auf dem Schirm — hier ist noch
    // nichts festgeschrieben, `verifyUnlockInput` wäre also die falsche Frage.
    if (formatUnlockSecret(secretInput) !== formatUnlockSecret(secretDraft)) {
      setSecretError(t('settings.unlockMismatch'));
      return;
    }
    const purpose = secretSetup;
    setUnlockSecret(secretDraft);
    setOwnSecret(getUnlockSecret());
    closeSecretSetup();
    if (purpose === "escalation") update({ ...settings, lastContactEudiEnabled: true });
  };

  const toggleLastContactEudi = (next: boolean) => {
    if (!next) {
      update({ ...settings, lastContactEudiEnabled: false });
      return;
    }
    openSecretSetup("escalation");
  };

  // „Links erlauben" (838). Standard AUS für alle. Ein FSK-0/6-Kind (mit Verwalter)
  // kann den Schalter nicht selbst umlegen — dann steuert ihn der Verwalter, und der
  // Schalter ist hier gesperrt + Hinweis. Der effektive Zustand kommt aus
  // `areLinksAllowed()`; das Live-Event deckt Selbst-Umschalten, Geräteabgleich und
  // Verwalter-Zustellung gleichermaßen ab.
  const [allowLinks, setAllowLinks] = useState(() => areLinksAllowed());
  const linksLockedByGuardian = isLinksLockedByGuardian();
  useEffect(() => {
    const sync = () => setAllowLinks(areLinksAllowed());
    // Die FSK-Stufe hängt am selben Ereignis (sie entscheidet über die
    // Eskalation der Tage-Sperre) — eine Stufen-Änderung muss hier ankommen,
    // ohne dass die Seite neu geöffnet wird.
    const syncFsk = () => setFskLevel(loadFsk()?.level ?? 0);
    window.addEventListener(ALLOW_LINKS_EVENT, sync);
    window.addEventListener("aregoland-fsk-updated", sync);
    window.addEventListener("aregoland-fsk-updated", syncFsk);
    return () => {
      window.removeEventListener(ALLOW_LINKS_EVENT, sync);
      window.removeEventListener("aregoland-fsk-updated", sync);
      window.removeEventListener("aregoland-fsk-updated", syncFsk);
    };
  }, []);

  // „Links auf Gefahren prüfen" (866). Standard AUS — wer nicht anschaltet, lädt
  // NIE etwas. Beim Anschalten werden die zwei freigegebenen Listen einmal direkt
  // beim Anbieter geladen (unser Server ist raus) und liegen danach lokal; ab da
  // prüft das Gerät ohne jeden weiteren Transfer. Der Schalter wandert P2P zu den
  // eigenen Geräten, die Listen NICHT — darum kann er hier AN sein, während auf
  // diesem Gerät noch nichts liegt (dann steht der Lade-Knopf da).
  const [linkSafety, setLinkSafety] = useState(() => isLinkSafetyEnabled());
  const [listStatus, setListStatus] = useState<LinkSafetyStatus>(() => getLinkSafetyStatus());
  const [listBusy, setListBusy] = useState(false);
  const [listProgress, setListProgress] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  // Alter des Bestands (866c) — aus derselben Übersicht wie der Rest, darum
  // zusammen mit ihr aktualisiert.
  const [listStale, setListStale] = useState(() => isLinkSafetyStale());
  const [listAgeDays, setListAgeDays] = useState<number | null>(() => linkSafetyAgeDays());
  useEffect(() => {
    const sync = () => {
      setLinkSafety(isLinkSafetyEnabled());
      setListStatus(getLinkSafetyStatus());
      setListStale(isLinkSafetyStale());
      setListAgeDays(linkSafetyAgeDays());
    };
    window.addEventListener(LINK_SAFETY_EVENT, sync);
    window.addEventListener(LINK_SAFETY_LISTS_EVENT, sync);
    return () => {
      window.removeEventListener(LINK_SAFETY_EVENT, sync);
      window.removeEventListener(LINK_SAFETY_LISTS_EVENT, sync);
    };
  }, []);

  const loadLists = useCallback(async () => {
    setListBusy(true);
    setListError(null);
    setListProgress(null);
    try {
      const result = await downloadLinkSafetyLists(p => {
        setListProgress(
          t('settings.linkSafetyLoading', {
            index: p.sourceIndex,
            count: p.sourceCount,
            name: p.sourceName,
            loaded: formatBytes(p.bytes),
          }),
        );
      });
      setListStatus(result.status);
      setListStale(isLinkSafetyStale());
      setListAgeDays(linkSafetyAgeDays());
      if (result.failed.length > 0) {
        setListError(t('settings.linkSafetyLoadFailed', { names: result.failed.join(', ') }));
      }
    } catch {
      setListError(t('settings.linkSafetyLoadFailed', { names: '—' }));
    } finally {
      setListProgress(null);
      setListBusy(false);
    }
  }, [t]);

  const toggleLinkSafety = (next: boolean) => {
    setLinkSafetyEnabled(next);
    setLinkSafety(next);
    // 2941f: aus heißt auch: ein laufendes Laden hört auf und legt nichts ab.
    if (!next) cancelLinkSafetyDownload();
    // Anschalten IST die bewusste Handlung, die den einmaligen Download erlaubt —
    // liegt schon etwas da, wird nichts nachgeladen (kein Transfer).
    if (next && !getLinkSafetyStatus().loaded) void loadLists();
  };

  const removeLists = async () => {
    await deleteLinkSafetyLists();
    setListStatus(getLinkSafetyStatus());
    setListStale(isLinkSafetyStale());
    setListAgeDays(linkSafetyAgeDays());
    setListError(null);
  };

  // Manueller Selbst-Lock (585ah): sperrt diese Identität sofort auf diesem
  // Gerät. Aufgesperrt wird nur mit dem Entsperr-Geheimnis (AccountLockedModal).
  // Nach dem Setzen des Flags lädt die App neu — der Boot liest `isSelfLocked()`
  // und blendet das Sperr-Modal über alles.
  //
  // 1061: Der Bestätigungs-Dialog ZEIGT den Wert, mit dem hier gleich wieder
  // aufgesperrt wird — vorher stand nur „du brauchst deinen EUDI-Hash" da, und
  // wo der zu finden ist, sagte niemand. Kein Abtipp-Zwang: das ist der
  // Notknopf, wer ihn drückt hat es eilig, und nachschlagen kann man den Wert
  // jederzeit in der Karte darüber. Festgeschrieben wird er erst beim
  // Bestätigen — wer abbricht, lässt nichts zurück.
  const [lockConfirmOpen, setLockConfirmOpen] = useState(false);
  const [lockSecret, setLockSecret] = useState<string | null>(null);

  const openSelfLockConfirm = () => {
    setLockSecret(getUnlockSecret() ?? generateUnlockSecret());
    setLockConfirmOpen(true);
  };

  const confirmSelfLock = () => {
    if (lockSecret) setUnlockSecret(lockSecret);
    setSelfLock();
    window.location.reload();
  };

  // Platform honesty follows the key itself, not the shell the app runs in: on
  // the Android shell the Keystore may have been unavailable or report SOFTWARE
  // (S7). The notice names what the key protects — only this device's identity,
  // not what the switches below cover.
  const [keyProtection] = useState<DeviceKeyProtection | null>(() =>
    deviceKeyProtection(loadIdentity(), hasTauriAndroidShell()),
  );

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t('settings.securityLockTitle')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="space-y-6 max-w-lg mx-auto">

          {/* State of THIS device — applies now and has to be read, so it stays
              standing (0.1.12), outside the cards, directly above the
              biometrics/PIN cards it explains. */}
          {keyProtection && (
            <NoticeBox
              tone={KEY_NOTICE[keyProtection].tone}
              icon={KEY_NOTICE_ICON[KEY_NOTICE[keyProtection].tone]}
            >
              {t(KEY_NOTICE[keyProtection].text)}
            </NoticeBox>
          )}

          {/* 4944f: no accordion, no section tiles, no explanation sentences —
              each group is a head + ONE card, rows split by divide-y
              (`SettingsGroup.Group`, same as 4936p/4937l/4943g). What every
              switch and button does is unchanged.
              App-Sperre (514a, hierher 1011b) — Biometrie, PIN, Untätigkeit. */}
          <AppLockSettingsSections />

          {/* Verbindungs-Sperren: Schalter 1 (kein Internet → gesperrt, 574e),
              Schalter 2 (letzter Kontakt zu lange her, 574f) samt Eskalation. */}
          <Group title={t('settings.securityLockOfflineGroupTitle')}>
            <div className="p-3">
              <SettingRow
                title={t('settings.securityLockOfflineRow')}
                checked={settings.offlineLockEnabled}
                onChange={(next) => update({ ...settings, offlineLockEnabled: next })}
              />
            </div>
            <div className="p-3 space-y-3">
              <SettingRow
                title={t('settings.securityLockLastContactRow')}
                checked={settings.lastContactLockEnabled}
                onChange={(next) => update({ ...settings, lastContactLockEnabled: next })}
              />
              {settings.lastContactLockEnabled && (
                <div className="ps-1">
                  <label className="block text-xs text-fg-muted mb-1" htmlFor="securityLastContact">
                    {t('settings.securityLockLastContactWindowLabel')}
                  </label>
                  <DurationInput
                    id="securityLastContact"
                    ariaLabel={t('settings.securityLockLastContactWindowAria')}
                    valueMs={settings.lastContactWindowMs}
                    onChange={(ms) => update({ ...settings, lastContactWindowMs: ms })}
                  />
                </div>
              )}
            </div>
            {/* Eskalation (1011c) — nur sichtbar, wenn die Tage-Sperre an ist.
                1057m: Wer die Stufe nicht hat, sieht die Zeile GAR NICHT (kein
                gesperrter Knopf, keine Alters-Begründung). SCHON EINGESCHALTET
                bleibt der Schalter sichtbar und bedienbar — sonst wäre ein
                Stufen-Wechsel eine Falle, aus der man nicht mehr herauskommt. */}
            {settings.lastContactLockEnabled
              && (settings.lastContactEudiEnabled || eudiEscalationAllowed) && (
              <div className="p-3 space-y-3">
                <SettingRow
                  title={t('settings.securityLockLastContactEudiRow')}
                  checked={settings.lastContactEudiEnabled}
                  onChange={toggleLastContactEudi}
                />
                {settings.lastContactEudiEnabled && (
                  <NoticeBox tone="warning" icon={<AlertCircle size={16} aria-hidden="true" />}>
                    {t('settings.securityLockLastContactEudiActive')}
                  </NoticeBox>
                )}
              </div>
            )}
          </Group>

          {/* Entsperr-Geheimnis (1061) — der Wert, mit dem jede Sperre dieser
              Seite wieder aufgeht. Anbieten, nicht erzwingen (P4). Der Notknopf
              (585ah) steht als letzte Zeile hier: das Geheimnis ist seine
              Voraussetzung (4944f, Aras Q850 — der gelbe Hinweis darüber ging). */}
          <Group title={t('settings.unlockSecretTitle')}>
            {ownSecret ? (
              <>
                <div>
                  <ActionRow
                    icon={secretRevealed
                      ? <EyeOff size={16} aria-hidden="true" />
                      : <Eye size={16} aria-hidden="true" />}
                    iconTone="accent"
                    title={t('settings.unlockSecretShowRow')}
                    actionLabel={secretRevealed
                      ? t('settings.unlockSecretHideBtn')
                      : t('settings.unlockSecretShowBtn')}
                    actionAriaLabel={secretRevealed
                      ? t('settings.unlockSecretHideBtn')
                      : t('settings.unlockSecretShowBtn')}
                    actionVariant="secondary"
                    onAction={() => setSecretRevealed(v => !v)}
                  />
                  {/* Erst auf Knopfdruck (Schulter-Mitleser). */}
                  {secretRevealed && (
                    <p className="text-sm text-fg font-mono break-all bg-surface-2 rounded-xl p-3 mx-4 mb-4 text-center tracking-wider">
                      {formatUnlockSecret(ownSecret)}
                    </p>
                  )}
                </div>
                <ActionRow
                  icon={<RefreshCw size={16} aria-hidden="true" />}
                  title={t('settings.unlockSecretRenewRow')}
                  actionLabel={t('settings.unlockSecretRenewBtn')}
                  actionAriaLabel={t('settings.unlockSecretRenewBtn')}
                  actionVariant="secondary"
                  onAction={() => openSecretSetup("card", true)}
                />
              </>
            ) : (
              <div>
                <div className="p-3 pb-0">
                  <NoticeBox tone="warning" icon={<AlertCircle size={16} aria-hidden="true" />}>
                    {t('settings.unlockSecretMissingNotice')}
                  </NoticeBox>
                </div>
                <ActionRow
                  icon={<KeyRound size={16} aria-hidden="true" />}
                  iconTone="accent"
                  title={t('settings.unlockSecretCreateRow')}
                  actionLabel={t('settings.unlockSecretCreateBtn')}
                  actionAriaLabel={t('settings.unlockSecretCreateBtn')}
                  onAction={() => openSecretSetup("card")}
                />
              </div>
            )}
            {/* Manueller Notknopf — dieses Gerät jetzt sperren (585ah). */}
            <ActionRow
              icon={<Lock size={16} aria-hidden="true" />}
              iconTone="danger"
              title={t('settings.selfLockTitle')}
              actionLabel={t('settings.selfLockBtn')}
              actionAriaLabel={t('settings.selfLockBtn')}
              actionVariant="danger"
              onAction={openSelfLockConfirm}
            />
          </Group>

          {/* Links — anderes Thema (was darf angezeigt/geprüft werden), steht
              darum unter den Schlössern. */}
          <Group title={t('settings.linksGroupTitle')}>
            {/* „Links erlauben" (838) — Standard AUS. Ein FSK-0/6-Kind kann den
                Schalter nicht selbst umlegen: dann steuert ihn der Verwalter. */}
            <div className="p-3 space-y-3">
              <SettingRow
                title={t('settings.allowLinksRow')}
                checked={allowLinks}
                onChange={(next) => { setSelfLinksAllowed(next); setAllowLinks(next); }}
                disabled={linksLockedByGuardian}
              />
              {/* 989: mit dem Namen des Verwalters, der ihn gesetzt hat. */}
              <GuardianLockNotice kategorie="allow_links" />
            </div>

            {/* „Links auf Gefahren prüfen" (866) — Standard AUS, opt-in. Die
                Größe steht als Wert-Zeile darunter (Aras Q851). */}
            <div className="p-3 space-y-3">
              <SettingRow
                title={t('settings.linkSafetyRow')}
                description={t('settings.linkSafetySizeLine', {
                  size: formatBytes(LINK_SAFETY_ESTIMATED_TRANSFER_BYTES),
                })}
                checked={linkSafety}
                onChange={toggleLinkSafety}
                disabled={listBusy}
              />

              {listBusy && (
                <NoticeBox tone="info" icon={<Download size={16} aria-hidden="true" />}>
                  {listProgress ?? t('settings.linkSafetyLoadingStart')}
                </NoticeBox>
              )}

              {/* Ansage-Bereich steht vorher schon da (0.1.64): der Fehler kommt nach dem Laden der Liste — sonst stumm. */}
              <LiveRegion tone="assertive">
                {!listBusy && listError && (
                  <NoticeBox tone="danger" icon={<AlertCircle size={16} aria-hidden="true" />}>
                    {listError}
                  </NoticeBox>
                )}
              </LiveRegion>

              {!listStatus.loaded && linkSafety && !listBusy && (
                <NoticeBox tone="warning" icon={<AlertCircle size={16} aria-hidden="true" />}>
                  {t('settings.linkSafetyMissing')}
                </NoticeBox>
              )}

              {/* 866c: Ist der Bestand älter als eine Woche, wird gefragt — nie
                  erzwungen. Mit der alten Liste wird ganz normal weitergeprüft. */}
              {listStatus.loaded && !listBusy && listStale && (
                <NoticeBox tone="warning" icon={<AlertCircle size={16} aria-hidden="true" />}>
                  {t('settings.linkSafetyStale', { count: listAgeDays ?? 0 })}
                </NoticeBox>
              )}
            </div>

            {/* Stand der Listen — eine Zeile der Karte, kein eigener Kasten (4944f). */}
            {listStatus.loaded && (
              <div className="flex items-center gap-3 p-4">
                <div className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 bg-accent-soft text-accent" aria-hidden="true">
                  <ShieldCheck size={16} aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-fg">
                    {t('settings.linkSafetyReadyTitle', {
                      count: listStatus.entryCount.toLocaleString(appLocale()),
                    })}
                  </p>
                  <p className="text-xs text-fg-muted">
                    {t('settings.linkSafetyReadyDesc', {
                      stored: formatBytes(listStatus.storedBytes),
                      transfer: formatBytes(listStatus.transferBytes),
                      date: listStatus.fetchedAt
                        ? new Date(listStatus.fetchedAt).toLocaleDateString(appLocale())
                        : '—',
                    })}
                  </p>
                </div>
              </div>
            )}

            {linkSafety && !listStatus.loaded && !listBusy && (
              <ActionRow
                icon={<Download size={16} aria-hidden="true" />}
                iconTone="accent"
                title={t('settings.linkSafetyLoadRow')}
                subtitle={t('settings.linkSafetySizeLine', {
                  size: formatBytes(LINK_SAFETY_ESTIMATED_TRANSFER_BYTES),
                })}
                actionLabel={t('settings.linkSafetyLoadBtn')}
                actionAriaLabel={t('settings.linkSafetyLoadBtn')}
                onAction={() => void loadLists()}
              />
            )}

            {listStatus.loaded && !listBusy && (
              <ActionRow
                icon={<RefreshCw size={16} aria-hidden="true" />}
                iconTone={listStale ? "accent" : "default"}
                title={t('settings.linkSafetyRefreshRow')}
                actionLabel={t('settings.linkSafetyRefreshBtn')}
                actionAriaLabel={t('settings.linkSafetyRefreshBtn')}
                onAction={() => void loadLists()}
              />
            )}

            {listStatus.loaded && !listBusy && (
              <ActionRow
                icon={<Trash2 size={16} aria-hidden="true" />}
                iconTone="danger"
                title={t('settings.linkSafetyDeleteRow')}
                actionLabel={t('settings.linkSafetyDeleteBtn')}
                actionAriaLabel={t('settings.linkSafetyDeleteBtn')}
                actionVariant="danger"
                onAction={() => void removeLists()}
              />
            )}

            <p className="text-xs text-fg-muted p-3">
              {t('settings.linkSafetySources')}:{' '}
              {/* Der Host des Anbieters steht mit dabei: der Name allein verrät
                  nicht, woher die Liste wirklich kommt (3256e). Das Gerät fragt
                  seit 3410 nur unseren Server, der holt sie dort. */}
              {LINK_SAFETY_SOURCES.map(s => `${s.name} (${s.license}, ${new URL(s.upstream).host})`).join(', ')}
            </p>
          </Group>

          {/* Die Erklaerung „wofuer sind diese Schloesser" stand hier als
              dauerhafte Box. Sie steht jetzt in der Anleitung („Schalter gegen
              Geraeteverlust"); der Hilfe-Verweis zeigt darauf (0.1.12/0.1.34). */}
          <HelpLink
            file="2 Mein Konto Bedienung.md"
            section="Schalter gegen Geräteverlust"
            label={t('settings.securityLockHelpLink')}
            onOpenHelp={onOpenHelp}
          />

        </div>
      </div>

      {/* Einrichtung des Entsperr-Geheimnisses (1011c, 1061) — zwei Schritte.
          Schritt 1 zeigt den Wert: wer ihn nie gesehen hat, bekommt hier die
          Gelegenheit, ihn wegzuschreiben. Schritt 2 fragt ihn ab, OHNE ihn noch
          anzuzeigen — abschreiben und im selben Atemzug wieder ablesen wäre kein
          Nachweis. Alles rein lokal; der Wert geht nirgendwohin. */}
      <CenteredDialog open={secretSetup !== null} onClose={closeSecretSetup} size="sm">
        <DialogTitle className="text-lg font-bold mb-1">
          {secretSetup === "escalation"
            ? t('settings.securityLockLastContactEudiSetupTitle')
            : t('settings.unlockSecretSetupTitle')}
        </DialogTitle>
        <DialogDescription className="text-sm text-fg-muted mb-4">
          {secretSetup === "escalation"
            ? t('settings.securityLockLastContactEudiSetupBody')
            : t('settings.unlockSecretSetupBody')}
        </DialogDescription>

        <NoticeBox tone="warning" icon={<AlertCircle size={16} aria-hidden="true" />}>
          {t('settings.unlockSecretSetupNotice')}
        </NoticeBox>

        {secretSetupStep === "show" ? (
          <div className="mt-3 space-y-3">
            <p className="text-xs text-fg-muted">
              {t('settings.unlockSecretSetupShow')}
            </p>
            <p className="text-sm text-fg font-mono break-all bg-surface-2 rounded-xl p-3 text-center tracking-wider">
              {formatUnlockSecret(secretDraft ?? "")}
            </p>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={closeSecretSetup} className="flex-1">
                {t('common.cancel')}
              </Button>
              <Button
                onClick={() => setSecretSetupStep("confirm")}
                disabled={!secretDraft}
                className="flex-1"
              >
                {t('settings.securityLockLastContactEudiSetupSaved')}
              </Button>
            </div>
          </div>
        ) : (
          <div className="mt-3 space-y-3">
            <p className="text-xs text-fg-muted">
              {t('settings.unlockSecretSetupConfirm')}
            </p>
            <TextField
              id="unlockSecretProof"
              label={t('settings.unlockSecretLabel')}
              value={secretInput}
              onChange={(v) => { setSecretInput(v); setSecretError(null); }}
              error={secretError ?? undefined}
              charwise
              autoFocus
            />
            <div className="flex gap-2">
              <Button
                variant="secondary"
                onClick={() => { setSecretSetupStep("show"); setSecretError(null); }}
                className="flex-1"
              >
                {t('settings.securityLockLastContactEudiSetupBack')}
              </Button>
              <Button
                onClick={confirmSecretSetup}
                disabled={!secretInput.trim()}
                className="flex-1"
              >
                {secretSetup === "escalation"
                  ? t('settings.securityLockLastContactEudiSetupConfirmBtn')
                  : t('settings.unlockSecretSetupConfirmBtn')}
              </Button>
            </div>
          </div>
        )}
      </CenteredDialog>

      {/* delete-confirm-ok: sperrt dieses Gerät, das Entsperr-Geheimnis öffnet es wieder; gelöscht wird nichts */}
      <CenteredAlertDialog open={lockConfirmOpen} onOpenChange={setLockConfirmOpen}>
        <div className="flex justify-center mb-4">
          <div className="bg-danger-soft p-4 rounded-2xl">
            <Lock size={32} className="text-danger" />
          </div>
        </div>
        <AlertDialogTitle className="text-lg font-bold text-fg text-center mb-2">
          {t('settings.selfLockConfirmTitle')}
        </AlertDialogTitle>
        <AlertDialogDescription className="text-sm text-fg-muted text-center leading-relaxed mb-4">
          {t('settings.selfLockConfirmDesc')}
        </AlertDialogDescription>
        {/* 1061: Der Wert steht hier, BEVOR zugesperrt wird — danach ist die
            Einstellungs-Seite ja weg. */}
        <p className="text-xs text-fg-muted text-center mb-2">
          {t('settings.selfLockConfirmSecretIntro')}
        </p>
        <p className="text-sm text-fg font-mono break-all bg-surface-2 rounded-xl p-3 text-center tracking-wider mb-6">
          {formatUnlockSecret(lockSecret ?? "")}
        </p>
        <div className="flex flex-col gap-2">
          <Button variant="danger" onClick={confirmSelfLock} block>
            {t('settings.selfLockConfirmBtn')}
          </Button>
          <AlertDialogCancel asChild>
            <Button variant="secondary" block>
              {t('common.cancel')}
            </Button>
          </AlertDialogCancel>
        </div>
      </CenteredAlertDialog>
    </div>
  );
}
