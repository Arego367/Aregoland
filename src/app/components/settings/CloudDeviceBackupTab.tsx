/**
 * CloudDeviceBackupTab — „Geräte & Sicherung" in der Wolke (Aufgabe 494e).
 *
 * EIN Ort für alles rund um Geräte-Abgleich und Sicherung — führt die früher
 * drei verstreuten Stellen zusammen (Mein Konto → Geräte, Mein Konto → Backup
 * „Cloud-Abgleich", Wolke-Schalter). Drei klare Ebenen, eine Sprache:
 *
 *  - EBENE 0: automatischer P2P-Geräte-Abgleich (immer an, kein Schalter).
 *    Statuszeile „solange ein Gerät da ist, ist alles sicher".
 *  - GERÄTE-LISTE: pro Gerät die Rolle (Hauptgerät / Dauer-Sicherung / Abbild),
 *    Umbenennen, Hauptgerät wählen, „Dauer-Sicherung auf diesem Gerät" (= der
 *    frühere storage-Modus), Entfernen.
 *  - EBENE 1: optionales Sicherungs-Ziel als EINE Auswahl — (a) ein eigenes
 *    Gerät, (b) eine Cloud, (c) nichts. (a) und (b) waren früher zwei getrennte
 *    Mechaniken (storage-Modus vs. Cloud-Backup) — hier eine Frage.
 *
 * Cloud-Zugang, Sicherungs-Umfang und das Zurückholen aus der eigenen Cloud
 * leben als Unter-Seiten hier (früher in BackupTab, das seit Aufgabe 577f
 * entfernt ist). Ein neues Gerät kommt über die Geräte-Kopplung (QR, Onboarding
 * Tür C) ins Konto — nur dabei reist das Konto-Geheimnis mit, aus dem der
 * Backup-Schlüssel abgeleitet wird (account-secret.ts). Die reine Hash-Suche
 * (`recoverByEudiHash`) findet nur den Server-Anker, kann die Sicherung aber
 * NICHT entschlüsseln.
 */

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  Trash2, Edit2, Check, X, Loader2, RefreshCw,
  Info, Star, HardDrive, MonitorSmartphone, CloudOff, RefreshCcw, ShieldOff,
  AlertTriangle,
  UserX, PowerOff, KeyRound, Fingerprint, Gauge, Plus, ChevronRight, Server, SlidersHorizontal,
} from "lucide-react";
import { useTranslation } from "@/i18n/react";
import i18n from "@/i18n/i18n";
import {
  CenteredAlertDialog,
  ConfirmDialog,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
} from "@/app/components/ui/AppDialog";
import { SESSION_TOKEN_CHANGED_EVENT } from "@/app/auth/session-token";
import {
  readOwnClusterDevices,
  unlinkDevice,
  resolveCloudDeviceMode,
  getElectedMainDeviceId,
  MAIN_DEVICE_CHANGED_EVENT,
  loadIdentity,
  getEudiHash,
  requiresTouchToSign,
  type LinkedDevice,
  type CloudDeviceMode,
} from "@/app/auth/identity";
import { ensureAccountKeyCert } from "@/app/lib/account-key-cert";
import {
  verifyUnlockInput,
  isUnlockOnLegacyAnchor,
  hasNoUnlockValue,
} from "@/app/auth/unlock-secret";
import {
  reportDeviceRevoked,
  POST_RESET_NOTICE_KEY,
  POST_RESET_NOTICE_DEVICE_REMOVED,
} from "@/app/auth/device-revocation";
import {
  beginAccountSecretRotation,
  getPendingRotationTargets,
  ACCOUNT_SECRET_ROTATION_CHANGED_EVENT,
} from "@/app/auth/account-secret-rotation";
import { renameAccountDevice, forgetAccountDevice } from "@/app/lib/account-devices";
import { buildDeviceCards, type DeviceCard } from "@/app/lib/device-directory";
import { deviceKindIcon, formatDeviceLastSeen } from "@/app/components/settings/device-list-parts";
import { wipeLocalAccount } from "@/app/auth/account-deletion";
import RescueBeforeWipeDialog from "./RescueBeforeWipeDialog";
import { loadSyncDecryptFailure, DEVICE_SYNC_BROKEN_EVENT, loadOwnLinkedDeviceIds } from "@/app/lib/device-sync";
import { loadSpaces } from "@/app/lib/spaces-domain";
import { isSpaceDead } from "@/app/lib/space-death";
import { isDeviceUnlisted, DEVICE_UNLISTED_EVENT } from "@/app/lib/device-unlisted";
import {
  getRemovedDeviceNotes,
  noteDeviceRemoved,
  dismissRemovedDeviceNote,
  REMOVED_DEVICES_CHANGED_EVENT,
} from "@/app/lib/removed-devices";
import {
  getSuspendedDeviceNotes,
  noteDeviceSuspended,
  dismissSuspendedDeviceNote,
  SUSPENDED_DEVICES_CHANGED_EVENT,
} from "@/app/lib/suspended-devices";
import { reportDeviceSuspended } from "@/app/auth/device-suspension";
import {
  getLocalEudiProof, setLocalEudiProof, formatEudiProofValue,
  generateSelfEudiProofValue, type EudiProof,
} from "@/app/auth/eudi-recovery";
import { getDepositState } from "@/app/lib/nest/nest-recovery";
import { cardsReady, whenCards } from "@/app/lib/core/app-core";
import { handOverSecretToNests, handoverRefusalKey, type NestHandoverResult } from "@/app/lib/nest/nest-secret-handover";
import InlineError from "../InlineError";
import { getNestByteTransport } from "@/app/lib/nest/nest-byte-transport";
import { ACCOUNT_PROOF_FP_EVENT, getAccountProofRecord, ownProofMatchesAccount } from "@/app/auth/account-proof-fp";
import { clearConfirmedOwnCache } from "@/app/lib/cloud-offload-engine";
import {
  setDeviceKeepMode,
  setOwnPrivacyOnly,
  deriveKeepMode,
  derivePrivacyOnly,
  cloudModeForKeepMode,
  type DeviceKeepMode,
} from "@/app/lib/device-keep-mode";
import { getNestPlacements, NEST_PLACEMENTS_CHANGED_EVENT } from "@/app/lib/nest/nest-placement-sync";
import {
  mayReplaceOriginalWithPreview,
  setMediaReduceConsent,
  subscribeMediaReduceConsent,
} from "@/app/lib/media-reduce-consent";
import AppHeader from "../AppHeader";
import Button from "../Button";
import SettingsCard from "../SettingsCard";
import NoticeBox from "../NoticeBox";
import LiveRegion from "../LiveRegion";
import StatusCard from "../StatusCard";
import DeviceConfirmBanner from "./DeviceConfirmBanner";
import { useDeviceTrust, deviceLockedHint } from "@/app/auth/device-trust";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import SettingRow from "../SettingRow";
import RadioCardGroup from "../RadioCardGroup";
import ActionRow from "../ActionRow";
import TextField from "../TextField";
import { TransferRateBody } from "./TransferRateCard";
import { TransferPriorityBody } from "./TransferSettingsTab";
// 4225y: the Nest's row in the device frame, and this device's capture switches.
import { useNestDevice, useNestSeen, nestSeenText } from "../cloud/NestPage";
import { guestNestName, guestPlaceOf } from "../cloud/nest-state";
import { NestCaptureControls } from "../cloud/NestCapture";
import type { NestDeviceEndpoint } from "@/app/lib/nest/nest-byte-transport";
import { isTauri } from "@/app/lib/tauri-bridge";
import AddDeviceByQrCard from "./AddDeviceByQrCard";
import VaultDeviceList from "./VaultDeviceList";
import HeldBackCard from "./HeldBackCard";
import { hasProviderAccounts } from "@/app/lib/cloud-provider-api";
import { writeLocal } from "@/app/lib/local-store";

type TFn = (key: string, opts?: Record<string, unknown>) => string;

interface Props {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  // 598k: optional — aus der Wolke (CloudScreen) heraus gibt es keine
  // In-Seite-Suche; dann wird der Such-Knopf im Kopf nicht gezeigt.
  onOpenSearch?: () => void;
  /** 4225y: the Nest's row opens the Nest page (from the Wolke). */
  onOpenNest?: (url: string) => void;
  /** 5121: opened from Wolke › Hinzufügen › „Gerät verbinden" — the panel stands open. */
  initialConnectOpen?: boolean;
}

export default function CloudDeviceBackupTab(props: Props) {
  const { t } = useTranslation();
  return <MainView {...props} t={t} />;
}

function MainView({ onBack, t, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch, onOpenNest, initialConnectOpen }: {
  onBack: () => void;
  t: TFn;
  onOpenProfile: () => void; onOpenQRCode: () => void; onOpenSettings: () => void; onOpenHelp?: () => void; onOpenSearch?: () => void;
  onOpenNest?: (url: string) => void;
  initialConnectOpen?: boolean;
}) {
  // 4225y: a device's own page (null = the list), and the „Gerät verbinden" panel.
  const [deviceView, setDeviceView] = useState<string | null>(null);
  const [connectOpen, setConnectOpen] = useState(!!initialConnectOpen);
  // The Nest addresses — their rows stand in the device frame (native only).
  const [nestEndpoints] = useState<NestDeviceEndpoint[]>(() => (isTauri() ? getNestByteTransport().getEndpoints() : []));
  const ownIdentity = useMemo(() => loadIdentity(), []);
  const ownDeviceId = ownIdentity?.deviceId ?? null;
  const eudi = getEudiHash();
  // 593a: Geräte entfernen ist eine kritische Aktion — nur auf EUDI-bestätigtem Gerät.
  const trusted = useDeviceTrust();
  // 1061: Womit dieses Gerät den Selbst-Rauswurf bestätigt. Regelfall ist das
  // Entsperr-Geheimnis; ohne eigenes noch übergangsweise der alte Anker.
  const unlockOnLegacyAnchor = isUnlockOnLegacyAnchor();
  const unlockField = unlockOnLegacyAnchor
    ? t('settings.accountLockedHashLabel')
    : t('settings.unlockSecretLabel');

  const [devices, setDevices] = useState<LinkedDevice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  // 1843r: steht, solange beim Entfernen die Fingerabdruck-Abfrage offen ist.
  const [certPromptOpen, setCertPromptOpen] = useState(false);
  // 2949f: steht, solange beim Entfernen das Nest den neuen Schlüssel bekommt
  // und dafür eine Fingerabdruck-Bestätigung offen ist.
  const [nestPromptOpen, setNestPromptOpen] = useState(false);
  // 2949al: a Nest that did not take the new key right after removing — the
  // notice with „Schlüssel übergeben" stands here until it did (later the
  // Nest card takes over).
  const [nestPending, setNestPending] = useState<{
    name: string; urls: string[]; done: boolean; notOwn: boolean; result: NestHandoverResult | null;
  } | null>(null);
  const [nestHanding, setNestHanding] = useState(false);
  // 941: Steckbrief + „zuletzt gesehen" liegen lokal, nicht in `devices` vom
  // Server — nach einem Umbenennen und bei jedem Abgleich neu einlesen.
  const [cardTick, setCardTick] = useState(0);
  const [cloudModeTarget, setCloudModeTarget] = useState<{ id: string; nextMode: CloudDeviceMode } | null>(null);
  // 851aq: Privatsphäre-Option des EIGENEN Geräts („bleibt nur auf diesem Gerät").
  // Sie lebt in der Nest-Wahl (`only-this`), darum aus der Karte abgeleitet und
  // auf deren Änderungs-Ereignis nachgeführt.
  const [privacyOnly, setPrivacyOnly] = useState(false);
  // 940: Erlaubnis dieses Geräts, vorhandene Originale durch ihr Vorschaubild zu
  // ersetzen, wenn der Platz eng wird. Geräte-lokal (kein Server-Feld), Default aus.
  const [reduceConsent, setReduceConsent] = useState(() => mayReplaceOriginalWithPreview());
  // 510q: Struktur A — Lösch-Bestätigung jetzt zustands-gesteuert (wie der
  // Hauptgerät-/Modus-Wechsel) statt als Trigger-Wrapper, damit die Zeile eine
  // kanonische ActionRow sein kann.
  const [removeTarget, setRemoveTarget] = useState<string | null>(null);
  // 3510bz: houses that would not move to this device — remove anyway?
  const [forceRemove, setForceRemove] = useState<{ device: LinkedDevice; houses: string[] } | null>(null);
  // 1029: „Dieses Gerät entfernen" leert den Zwischenspeicher — das passiert erst
  // nach ausdrücklicher Bestätigung, nicht auf einen Tastendruck (Aras 1018n:
  // „Nicht einfach alles löschen wenn es nur gedrückt wird"). Bestätigt wird
  // seit 1061 mit dem Entsperr-Wert (`verifyUnlockInput`), nicht mit dem
  // EUDI-Anker. Steht hier ein Wert, ist die Rückfrage beantwortet und die
  // Eingabe offen.
  const [selfRemoveConfirm, setSelfRemoveConfirm] = useState(false);
  /** 2099b: the rescue step in front of `removeOwnDevice`, which wipes this device. */
  const [selfRemoveRescue, setSelfRemoveRescue] = useState(false);
  const [selfRemoveInput, setSelfRemoveInput] = useState("");
  const [selfRemoveError, setSelfRemoveError] = useState<string | null>(null);
  // 510q: Akkordeon — genau eine Karte gleichzeitig offen (Geräte-Karten je
  // deviceId, plus die „Zusätzliche Sicherung"-Karte). Referenz: Menschen-Seite.
  const [openSection, setOpenSection] = useState<string | null>(null);
  // 1349f: Sprung von den beiden Status-Karten oben („steht nicht in der Liste",
  // „Abgleich-Ausfall") direkt an den Code dieses Geräts. Beide zeigten bis
  // hierher auf die eigene Karte „Dieses Gerät neu koppeln"; die ist in der
  // Karte „Gerät verbinden" aufgegangen. Ein Zähler statt eines Schalters, damit
  // ein zweiter Druck auch dann wieder aufklappt, wenn der Nutzer zwischendurch
  // geschlossen hat.
  const [showCodeSignal, setShowCodeSignal] = useState(0);
  // 4225y: the code lives in the „Gerät verbinden" panel now — a status card
  // asking for it opens the panel first, then hands the signal on once the
  // card is there (it reacts only to a rise after it mounted, 1349f).
  const [cardCodeSignal, setCardCodeSignal] = useState(0);
  // 4873: a setTimeout(0) hand-on raced the panel's mount — when the timer
  // fired before React rendered the open panel, both updates landed in one
  // render, the card mounted with the raised value already and never opened
  // the code. Now the rise waits in a ref until a commit shows the panel.
  const pendingCardCode = useRef(false);
  useEffect(() => {
    if (!showCodeSignal) return;
    pendingCardCode.current = true;
    setDeviceView(null);
    setConnectOpen(true);
  }, [showCodeSignal]);
  useEffect(() => {
    if (!pendingCardCode.current || !connectOpen || deviceView !== null) return;
    pendingCardCode.current = false;
    setCardCodeSignal((n) => n + 1);
  }, [showCodeSignal, connectOpen, deviceView]);
  const toggleSection = (key: string) => setOpenSection((cur) => (cur === key ? null : key));
  // 662p: erwiesener Abgleich-Ausfall (dieses Gerät kann ein Geschwister-Gerät
  // nicht mehr entschlüsseln) — Dauer-Warnung oben, Weg: Relink-Karte öffnen.
  const [syncBroken, setSyncBroken] = useState(() => loadSyncDecryptFailure() !== null);
  useEffect(() => {
    const handler = () => setSyncBroken(loadSyncDecryptFailure() !== null);
    window.addEventListener(DEVICE_SYNC_BROKEN_EVENT, handler);
    return () => window.removeEventListener(DEVICE_SYNC_BROKEN_EVENT, handler);
  }, []);
  // 1131b (S6): Dieses Gerät steht nach mehreren unabhängigen Abrufen nicht in
  // der Geräte-Liste des Kontos. Die Liste unten zeigt die Server-Antwort
  // unverändert und bemerkt das eigene Fehlen nicht — hier steht es ausdrücklich.
  const [unlisted, setUnlisted] = useState(() => isDeviceUnlisted());
  useEffect(() => {
    const handler = () => setUnlisted(isDeviceUnlisted());
    window.addEventListener(DEVICE_UNLISTED_EVENT, handler);
    return () => window.removeEventListener(DEVICE_UNLISTED_EVENT, handler);
  }, []);
  // 1029 (S6): Notizen über entfernte Geräte. Sie reisen P2P mit — deshalb auch
  // auf das Änderungs-Ereignis hören und nicht nur einmal beim Öffnen lesen.
  const [removedNotes, setRemovedNotes] = useState(() => getRemovedDeviceNotes());
  useEffect(() => {
    const handler = () => setRemovedNotes(getRemovedDeviceNotes());
    window.addEventListener(REMOVED_DEVICES_CHANGED_EVENT, handler);
    return () => window.removeEventListener(REMOVED_DEVICES_CHANGED_EVENT, handler);
  }, []);
  // 1531 (S6): Geräte, bei denen der frische Abgleich-Schlüssel nach einem
  // Entfernen noch aussteht. Der Wechsel geschieht NICHT überall sofort — er
  // braucht ein Treffen mit genau diesem Gerät hier. Bis dahin ist der alte
  // Schlüssel dort noch in Gebrauch, und das ist ein herabgesetzter Zustand:
  // Er gehört sichtbar, statt hinter einem „sofort" zu verschwinden.
  const [rotationPending, setRotationPending] = useState<string[]>(() => getPendingRotationTargets());
  useEffect(() => {
    const handler = () => setRotationPending(getPendingRotationTargets());
    window.addEventListener(ACCOUNT_SECRET_ROTATION_CHANGED_EVENT, handler);
    return () => window.removeEventListener(ACCOUNT_SECRET_ROTATION_CHANGED_EVENT, handler);
  }, []);
  // 1159 (S6): dasselbe für stillgelegte Geräte. Ein stillgelegtes Gerät bleibt
  // in der Liste stehen und sieht dort aus wie jedes andere — ohne Notiz wüsste
  // an einem dritten Gerät niemand, dass es gerade nichts tut.
  const [suspendedNotes, setSuspendedNotes] = useState(() => getSuspendedDeviceNotes());
  useEffect(() => {
    const handler = () => setSuspendedNotes(getSuspendedDeviceNotes());
    window.addEventListener(SUSPENDED_DEVICES_CHANGED_EVENT, handler);
    return () => window.removeEventListener(SUSPENDED_DEVICES_CHANGED_EVENT, handler);
  }, []);
  // 1159: „Aus der Ferne stilllegen" — Ziel-Gerät der offenen Rückfrage.
  const [suspendTarget, setSuspendTarget] = useState<string | null>(null);
  /**
   * Der EUDI-Nachweis dieses Kontos — der einzige Weg zurück aus einer
   * Stilllegung. Beim Öffnen des Dialogs wird er ANGEZEIGT: nach dem Stilllegen
   * kommt man an das Ziel-Gerät vielleicht so bald nicht wieder heran (gleiche
   * Regel wie beim Notknopf, 2.7.6, der sein Entsperr-Geheimnis auch gleich
   * mitzeigt).
   *
   * Liegt noch keiner, WÜRFELT der Dialog einen — sonst hinge die Fern-
   * Stilllegung daran, dass jemand schon ein Nest betreibt: heute entsteht der
   * Nachweis ausschließlich beim Hinterlegen der Konto-Rettung, und die braucht
   * ein Nest (`depositRecoveryVault` bricht ohne Nest-Adresse ab). Ein Gerät
   * zumachen zu können darf an einem Nest nicht hängen.
   *
   * Festgeschrieben wird erst beim Bestätigen (`suspendDevice`) — ein Abbruch
   * lässt nichts zurück. Genau die Regel aus 2.7.6: ein still im Hintergrund
   * gewürfelter Wert wäre kein Schutz, sondern eine Falle.
   *
   * EINE Ausnahme: Liegt eine Konto-Rettung auf einem Nest, der Nachweis aber
   * NICHT mehr lokal (geräumter Speicher), dürfen wir keinen neuen erfinden —
   * der aufgeschriebene ist dann die Wahrheit, und ein frischer machte den
   * Tresor dort nicht auf. Dann bleibt die Zeile gesperrt, mit Grund.
   */
  const storedEudiProof = getLocalEudiProof();
  // 3835l: the deposit memo is read by the core's cards module, which loads
  // after the first paint. Until it stands the memo counts as present: the row
  // stays locked rather than offer a fresh proof over a deposit on a Nest.
  const [cardsUp, setCardsUp] = useState(cardsReady);
  useEffect(() => {
    if (cardsUp) return;
    let alive = true;
    void whenCards().then(() => { if (alive) setCardsUp(true); });
    return () => { alive = false; };
  }, [cardsUp]);
  const hasNestDeposit = cardsUp ? getDepositState() !== null : true;
  // Nur EINMAL würfeln, solange die Seite steht — sonst zeigte jeder Re-Render
  // einen anderen Wert, und der Mensch schriebe den falschen ab.
  const [draftProof] = useState<EudiProof>(() => ({ source: "self", value: generateSelfEudiProofValue() }));
  // 2941cq: the account's fingerprint lives on every device, and a target
  // refuses a suspension with another one. A proof that is not the account's —
  // none here while another device holds it, or a different one here — would
  // only produce a refused flag while the person believes the device is shut
  // (S6). Then the row stays closed with the same reason as a missing proof.
  const [proofIsAccounts, setProofIsAccounts] = useState(true);
  const candidateProof: EudiProof | null = storedEudiProof ?? (hasNestDeposit ? null : draftProof);
  const storedProofKey = storedEudiProof ? `${storedEudiProof.source}|${storedEudiProof.value}` : "";
  const [accountProofTick, setAccountProofTick] = useState(0);
  useEffect(() => {
    const bump = () => setAccountProofTick((n) => n + 1);
    window.addEventListener(ACCOUNT_PROOF_FP_EVENT, bump);
    return () => window.removeEventListener(ACCOUNT_PROOF_FP_EVENT, bump);
  }, []);
  useEffect(() => {
    let alive = true;
    void ownProofMatchesAccount(storedEudiProof ?? (getAccountProofRecord() ? null : draftProof))
      .then((ok) => { if (alive) setProofIsAccounts(ok); })
      .catch(() => { if (alive) setProofIsAccounts(false); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storedProofKey, draftProof, accountProofTick]);
  const eudiProof: EudiProof | null = proofIsAccounts ? candidateProof : null;
  /** Ist das ein frisch gewürfelter Wert, den der Mensch noch nie gesehen hat? */
  const proofIsNew = !storedEudiProof && eudiProof !== null;

  const refresh = useCallback(async () => {
    setError(null);
    try {
      // 1131l: CLUSTER-relativ statt roher `!isSeparated`-Filter. Der rohe Filter
      // ist aus Sicht eines abgespaltenen Profils invertiert (identity.ts): er warf
      // dessen EIGENE Zeile weg und behielt die des Haupt-Kontos — ein abgespaltenes
      // Profil sah also immer die fremden Geräte samt Namen, Online-Zustand und
      // Knöpfen. Nicht der Abgleich war da kaputt, sondern die Trennung (2.7.4).
      //
      // Und gezeigt wird nur eine Antwort, in der das EIGENE Gerät steht (2.7.14):
      // fehlt es, liefert die Cluster-Auflösung den Haupt-Cluster-Rückfall — für ein
      // entferntes abgespaltenes Profil wären das wieder fremde Geräte. Eine Liste,
      // für die dieses Gerät nicht einstehen kann, zeigt es nicht. `unanswered`
      // (Registry weg) endet wie bisher in einer leeren Liste.
      const { devices: cluster, self: ownEntry } = await readOwnClusterDevices();
      setDevices(ownEntry === 'listed' ? cluster : []);
    } catch {
      setError(t('settings.devicesLoadError'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    refresh();
    const iv = setInterval(refresh, 30_000);
    return () => clearInterval(iv);
  }, [refresh]);

  useEffect(() => {
    const handler = () => { refresh(); };
    window.addEventListener(MAIN_DEVICE_CHANGED_EVENT, handler);
    window.addEventListener('aregoland-cloud-device-mode-changed', handler);
    // 1171: Die Registry gibt die Liste nur noch gegen den Session-Token heraus
    // (der Server schneidet sie am Aufrufer zu). Beim kalten Start kommt der Token
    // erst mit dem WS-Handshake — ohne dieses Signal stünde die Seite bis zum
    // nächsten 30-s-Takt leer da, obwohl längst alles bereit ist.
    window.addEventListener(SESSION_TOKEN_CHANGED_EVENT, handler);
    return () => {
      window.removeEventListener(MAIN_DEVICE_CHANGED_EVENT, handler);
      window.removeEventListener('aregoland-cloud-device-mode-changed', handler);
      window.removeEventListener(SESSION_TOKEN_CHANGED_EVENT, handler);
    };
  }, [refresh]);

  // 851aq: Nest-Wahl + daraus die Privatsphäre-Option lesen und nachführen.
  useEffect(() => {
    // 3835m: the map is card 10's (cards module) — read once it stands.
    if (!cardsUp) return;
    const read = () => {
      setPrivacyOnly(ownDeviceId ? derivePrivacyOnly(getNestPlacements(), ownDeviceId) : false);
    };
    read();
    window.addEventListener(NEST_PLACEMENTS_CHANGED_EVENT, read);
    return () => window.removeEventListener(NEST_PLACEMENTS_CHANGED_EVENT, read);
  }, [ownDeviceId, cardsUp]);

  // 940: Erlaubnis nachführen, falls sie woanders (anderer Screen) umgestellt wird.
  useEffect(() => subscribeMediaReduceConsent(() => setReduceConsent(mayReplaceOriginalWithPreview())), []);

  const startRename = (device: LinkedDevice) => {
    setRenamingId(device.deviceId);
    // Mit dem angezeigten Namen vorbelegen — inklusive Vorschlag/„Gerät N",
    // damit das Feld nie leer aufgeht und Aras sieht, was er gerade ändert.
    setRenameValue(cards.get(device.deviceId)?.label ?? "");
  };
  // 941 (Schritt C): Der Name lebt im Steckbrief und reist P2P über den
  // Konto-Geräte-Topf zu den anderen Geräten — der Server erfährt ihn NICHT
  // mehr (früher `setLinkedDeviceName` → `POST /identity/rename`).
  const commitRename = (device: LinkedDevice) => {
    const name = renameValue.trim();
    setBusyId(device.deviceId);
    try {
      if (!renameAccountDevice(device.deviceId, name)) {
        setError(t('settings.deviceRenameFailed'));
        return;
      }
      setRenamingId(null);
      setCardTick(v => v + 1);
    } finally {
      setBusyId(null);
    }
  };
  // 685/1029: Ein ANDERES Gerät ablösen — der EINE Weg dafür (seit 1029i gibt es
  // keine zweite Aktion mehr, siehe unten bei der Zeile):
  //  1. Ablösen (unlink) — Registry-Eintrag weg.
  //  2. Konto-Geheimnis-Rotation der verbleibenden Geräte
  //     (account-secret-rotation.ts). Sie wirkt auf DIESER Seite und wartet
  //     nicht darauf, dass das entfernte Gerät je wieder auftaucht — das ist ihr
  //     Wert. Hier stand bis 1531 „das entfernte kommt an nichts Neues mehr
  //     heran … DAS ist der Teil, der wirklich schützt"; gemessen trägt das
  //     nicht so weit: sofort wechselt nur DIESES Gerät, die übrigen erst bei
  //     ihrem nächsten Treffen mit ihm (1531c). Was noch aussteht, steht als
  //     Karte in der Liste unten (S6), und der Bestätigungs-Text sagt es auch.
  //  3. Sperr-Flag hinterlegen — das entfernte Gerät legt sich damit still,
  //     sobald es das nächste Mal Kontakt hat (device-revocation.ts → 1029:
  //     Sperre, kein Fern-Löschen).
  //  4. Ereignis merken, damit ALLE verbleibenden Geräte zeigen, dass hier eines
  //     entfernt wurde (S6) — nicht nur das, an dem gerade jemand steht.
  //
  // 1029: Schritt 3 ist BEMÜHEN, keine Bedingung. Bis hierher brach das
  // Entfernen ab, wenn das Flag nicht durchkam (685) — damals hing daran der
  // Säuberungs-Befehl. Jetzt trägt es nur die Sperre, und der Nutzer muss sein
  // Gerät auch loswerden können, wenn der Server gerade nicht antwortet.
  // Klappt es nicht, steht es als Hinweis da statt als stiller Fehlschlag (S6).
  const removeOtherDevice = async (device: LinkedDevice, opts: { removeAnyway?: boolean } = {}) => {
    let rotated = false;
    let secretRotated = false;
    setBusyId(device.deviceId);
    try {
      // 3510bh (Aras 3510bf): a house belongs to the account, not to the
      // device that founded it — before that device goes, each house it
      // founded moves its seat here, while the account key it certified still
      // holds (after the rotation below that move could not be signed any
      // more). Not moved = not removed, and the person is told which house.
      // 3510bz: a refusal never keeps a lost phone linked — the person may
      // remove anyway; only a missing network asks for a retry.
      const { moveFounderSeatsFrom, removalAfterSeatMoves } = await import("@/app/lib/space-member-continue");
      const moved = await moveFounderSeatsFrom(device.deviceId);
      const next = removalAfterSeatMoves(moved, opts.removeAnyway);
      if (next === 'retry') {
        setError(t('settings.deviceRemoveHouseMoveFailed', { houses: moved.unreachable.join(', ') }));
        return;
      }
      if (next === 'ask') {
        setForceRemove({ device, houses: moved.failed });
        return;
      }
      // 2943 (E LOW 13): unlink FIRST, flag after. The revocation flag lays
      // the other device still — set before an unlink that then fails, a
      // device stayed in the account yet locked itself out.
      const remaining = await unlinkDevice(device.deviceId);
      const flagOk = await reportDeviceRevoked(device.deviceId).catch(() => false);
      // 1531 (Befund 1531s): im SELBEN Zug aus der geteilten Geräte-Liste nehmen.
      // Sie wurde bis hierher nur beim App-Start geräumt — bis dahin versiegelte
      // ein Kind seine Kinderschutz-Meldungen weiter für dieses Gerät, und das
      // Gerät öffnete sie. Zwei verschiedene Listen: die Peer-Liste des Abgleichs
      // kommt aus der Registry und schrumpft sofort, DIESE hier nicht.
      forgetAccountDevice(device.deviceId);
      const rotationTargets = remaining
        .filter(d => !d.isSeparated && d.deviceId !== device.deviceId)
        .map(d => d.deviceId);
      const { keyRotated } = await beginAccountSecretRotation(rotationTargets);
      secretRotated = true;
      noteDeviceRemoved(device.deviceId, deviceLabel(device.deviceId), flagOk, keyRotated);
      if (!flagOk) setError(t('settings.deviceRemoveSignalFailed'));
      await refresh();
      rotated = keyRotated;
    } catch {
      setError(t('settings.deviceRemoveFailed'));
    } finally {
      setBusyId(null);
    }
    // 1843r: Ein Fingerabdruck-Konto bestätigt den NEUEN Konto-Schlüssel gleich
    // hier, in dem Ablauf, den der Mensch selbst begonnen hat — sonst zählen
    // seine übrigen Geräte bei Kontakten und in Häusern erst, wenn er es später
    // nachholt. Das Entfernen hängt NIE daran: es ist oben schon geschehen.
    // Abgebrochen, gescheitert, kein Sensor — dann bleibt der bekannte Hinweis
    // „Gerät bestätigen" stehen (**P16**).
    if (rotated && requiresTouchToSign(loadIdentity())) {
      setCertPromptOpen(true);
      try { await ensureAccountKeyCert({ allowTouch: true }); } catch { /* bleibt beim Hinweis */ }
      setCertPromptOpen(false);
    }
    // 2949f: Das Nest steht nicht in der Geräte-Leitung, über die die übrigen
    // Geräte das neue Geheimnis bekommen — es bekommt es hier direkt. Ohne das
    // antwortete es allen Geräten mit „nicht angemeldet", und das entfernte
    // Gerät kam mit dem alten Geheimnis weiter überall hinein.
    if (secretRotated) {
      const nestUrls = getNestByteTransport().getEndpoints()
        .filter((e) => e.deviceId !== device.deviceId)
        .map((e) => e.url);
      if (nestUrls.length) {
        const touch = requiresTouchToSign(loadIdentity());
        if (touch) setNestPromptOpen(true);
        const results = await handOverSecretToNests(nestUrls);
        if (touch) setNestPromptOpen(false);
        const open = nestUrls.filter((_, i) => results[i] !== 'handed' && results[i] !== 'current' && results[i] !== 'nothing');
        if (open.length) {
          setNestPending({
            name: deviceLabel(device.deviceId), urls: open, done: false,
            notOwn: open.every((u) => results[nestUrls.indexOf(u)] === 'not_own'),
            result: null,
          });
        }
      }
    }
  };
  /** 2949al: „Schlüssel übergeben" under the notice — the Nests that are still open. */
  const retryNestHandover = async () => {
    if (!nestPending) return;
    setNestHanding(true);
    const results = await handOverSecretToNests(nestPending.urls);
    setNestHanding(false);
    const open = nestPending.urls.filter((_, i) => results[i] !== 'handed' && results[i] !== 'current');
    if (!open.length) { setNestPending({ ...nestPending, urls: [], done: true, result: null }); return; }
    // The line says the first reason that still stands (a cancelled
    // fingerprint says nothing).
    const first = results.find((r) => r !== 'handed' && r !== 'current') ?? null;
    setNestPending({
      ...nestPending, urls: open,
      notOwn: open.every((u) => results[nestPending.urls.indexOf(u)] === 'not_own'),
      result: first,
    });
  };
  /**
   * 685/1029: Eigenes Gerät entfernen = DIESES Gerät verlässt das Konto und
   * leert seinen Zwischenspeicher.
   *
   * Läuft ERST, wenn das Entsperr-Geheimnis eingegeben und lokal verglichen
   * wurde — der
   * Aufrufer ist die Hash-Eingabe unten, nicht die ActionRow. Aras (1018n):
   * „Bestätigung durch EUDI zum Löschen. Nicht einfach alles löschen wenn es nur
   * gedrückt wird." Die Bestätigung IST hier die Funktion: ohne sie wäre das ein
   * Knopf, der Daten vernichtet, weil jemand danebengegriffen hat.
   *
   * Reihenfolge: erst ablösen (das Entfernen muss auf der anderen Seite
   * ankommen, sonst ist das Gerät nur lokal leer und im Konto weiter drin),
   * dann leeren. Ein Sperr-Flag braucht es nicht — wir säubern ja selbst; und
   * die verbleibenden Geräte brauchen keine Rotation, dieses Gerät vergisst das
   * Geheimnis mit dem Wipe. Nach dem Reload startet die App leer.
   */
  const removeOwnDevice = async () => {
    if (!ownDeviceId) return;
    // 3510bh: a device that founded a house cannot hand its seat to another
    // device from here (that device signs everything anew) — the other device
    // removes this one, and the houses move there.
    if (loadOwnLinkedDeviceIds().length > 0 && loadSpaces().some((sp) => sp.founderId === ownDeviceId && !isSpaceDead(sp.id))) {
      setError(t('settings.deviceRemoveOwnFounder'));
      return;
    }
    setBusyId(ownDeviceId);
    try {
      await unlinkDevice(ownDeviceId);
    } catch {
      setError(t('settings.deviceRemoveFailed'));
      setBusyId(null);
      return;
    }
    let wiped = false;
    try { wiped = await wipeLocalAccount(); } catch { /* Reload startet trotzdem */ }
    // 2949 (J F5): „removed and therefore reset" only when it is true — with a
    // mirror file left, the next start of the shell brings the account back.
    if (wiped) writeLocal(POST_RESET_NOTICE_KEY, POST_RESET_NOTICE_DEVICE_REMOVED);
    window.location.reload();
  };

  /**
   * 1029: Die Bestätigung vor dem Leeren. Rein lokal — 1061: gegen das
   * Entsperr-Geheimnis (`auth/unlock-secret.ts`), das der Server nie zu sehen
   * bekommt, nicht mehr gegen den öffentlichen Anker `eudi_hash`. Niemand außer
   * dem Halter dieses Werts kann das auslösen, wir auch nicht.
   *
   * NICHT der EUDI-Nachweis (1219). Der liegt bei `suspendDevice` weiter unten
   * und prüft etwas anderes (`eudi-recovery.ts`); bis 1219 hieß dieser Weg hier
   * ebenso „…ByEudi" und wurde deshalb in 1159 einmal dafür gehalten. Name und
   * geprüfter Wert sagen jetzt dasselbe — wer das umbaut, hält sie zusammen.
   *
   * Ehrlich benannte Grenze (S7): Der Wert liegt lokal auf dem Gerät. Er hält
   * jeden auf, der den Knopf nur drückt — er hält niemanden auf, der den
   * Gerätespeicher direkt ausliest. Genau das, und nicht mehr, verspricht auch
   * der Text daneben.
   */
  const confirmSelfRemoveByUnlock = async () => {
    // 1261: dieselbe EINE Bedingung wie in den Sperr-Bildschirmen
    // (`hasNoUnlockValue`), nur mit anderem Ausweg — siehe unten.
    if (hasNoUnlockValue()) {
      // Dieselbe Lage wie in den Sperr-Bildschirmen — aber ein ANDERER Ausweg,
      // deshalb seit 1195 ein eigener Text (`settings.accountLockedNoHash` hängt
      // jetzt am Sackgassen-Fall der Sperren). Hier steht der Mensch IN der
      // geöffneten App: er kann sich unter Sicherheit ein Entsperr-Geheimnis
      // anlegen und ist damit durch. Ihn stattdessen auf „App-Daten im
      // Betriebssystem löschen" zu schicken, wäre der weit drastischere Weg an
      // dem vorbei, der direkt nebenan liegt.
      setSelfRemoveError(t('settings.deviceSelfRemoveNoValue'));
      return;
    }
    if (!verifyUnlockInput(selfRemoveInput)) {
      setSelfRemoveError(t('settings.unlockMismatch'));
      return;
    }
    // 2099b: the unlock value proved the intent; the rescue is the last moment
    // at which anything can still be kept. It stands BETWEEN the two, not before
    // the check — the check is what keeps a stray press out, and offering the
    // archive to a stray press would be noise (P13).
    setSelfRemoveConfirm(false);
    setSelfRemoveInput("");
    setSelfRemoveRescue(true);
  };

  /**
   * 1159: Ein anderes eigenes Gerät aus der Ferne stilllegen.
   *
   * Bewusst KURZ und ohne Nebenwirkungen — anders als das Entfernen daneben
   * rotiert hier nichts, wird nichts abgelöst und nichts geleert. Die
   * Stilllegung besteht allein aus dem signierten Flag; kommt es nicht durch,
   * ist NICHTS passiert, und genau das sagt der Hinweis dann auch (S6/S7). Beim
   * Entfernen darf das Flag scheitern, weil dort die Rotation den eigentlichen
   * Schutz trägt — hier gibt es nichts, was es auffangen könnte.
   */
  const suspendDevice = async (device: LinkedDevice) => {
    if (!eudiProof) return;
    setBusyId(device.deviceId);
    setError(null);
    try {
      // Erst JETZT festschreiben — vorher war es nur ein angezeigter Entwurf.
      // Und zwar VOR dem Absetzen: das Flag trägt seinen Fingerabdruck, und ein
      // Nachweis, der nur im Flag steht und nirgends sonst, wäre keiner.
      if (proofIsNew) setLocalEudiProof(eudiProof);
      const ok = await reportDeviceSuspended(device.deviceId, eudiProof);
      if (!ok) {
        setError(t('settings.deviceSuspendFailed'));
        return;
      }
      noteDeviceSuspended(device.deviceId, deviceLabel(device.deviceId));
      setSuspendTarget(null);
    } catch {
      setError(t('settings.deviceSuspendFailed'));
    } finally {
      setBusyId(null);
    }
  };

  const removeDevice = async (device: LinkedDevice) => {
    if (device.deviceId === ownDeviceId) {
      // Kein Löschen auf Tastendruck: erst die Entsperr-Bestätigung öffnen.
      setSelfRemoveInput("");
      setSelfRemoveError(null);
      setSelfRemoveConfirm(true);
      return;
    }
    await removeOtherDevice(device);
  };
  // 717: Das Hauptgerät wählt die App automatisch (ältestes Personen-Gerät) —
  // kein manueller Wechsel mehr. `electedMainId` treibt die passive Anzeige.
  const electedMainId = getElectedMainDeviceId();
  const isElectedMain = (device: LinkedDevice): boolean =>
    electedMainId === null ? device.deviceId === ownDeviceId : device.deviceId === electedMainId;
  const requestCloudModeChange = (device: LinkedDevice, nextMode: CloudDeviceMode) => {
    // 851aq: gegen die ABGELEITETE Wahl prüfen, nicht gegen den rohen Wolke-Wert.
    // Ein überführtes Gerät (kein ausdrücklicher Wert, Standard `mirror`, Nest hält)
    // zeigt „Behalten"; verglichen mit dem rohen `mirror` wäre ein Klick auf
    // „Nur Vorschau" ein Gleichstand und würde still verschluckt.
    const current = deriveKeepMode(device.cloudDeviceMode, resolveCloudDeviceMode(device));
    if (cloudModeForKeepMode(current) === nextMode) return;
    setCloudModeTarget({ id: device.deviceId, nextMode });
  };
  const confirmCloudModeChange = async () => {
    if (!cloudModeTarget) return;
    setBusyId(cloudModeTarget.id);
    try {
      // 851aq: EINE Wahl je Gerät — `setDeviceKeepMode` schreibt den Wolke-Modus UND
      // gleicht (beim eigenen Gerät) die Nest-Wahl aller Bereiche daran an. Ein
      // fremdes Gerät zieht selbst nach, sobald es die Änderung sieht.
      await setDeviceKeepMode(cloudModeTarget.id, cloudModeTarget.nextMode === 'storage' ? 'keep' : 'preview');
      if (cloudModeTarget.id === ownDeviceId && cloudModeTarget.nextMode === 'mirror') {
        // 2949s (J F7): only what the cloud really holds goes — a copy whose
        // upload never finished is the only one and stays.
        try { await clearConfirmedOwnCache(ownDeviceId); } catch {}
      }
      setCloudModeTarget(null);
      await refresh();
    } catch {
      setError(t('settings.deviceModeFailed'));
    } finally {
      setBusyId(null);
    }
  };

  /**
   * 940: Erlaubnis umschalten, vorhandene Originale durch ihr Vorschaubild zu
   * ersetzen. Rein lokal, kein Server-Aufruf — jedes Gerät wird einzeln gefragt.
   */
  const toggleReduceConsent = (on: boolean) => {
    setMediaReduceConsent(on);
    setReduceConsent(on);
  };

  /** Privatsphäre-Option des EIGENEN Geräts umschalten (nur lokal setzbar). */
  const togglePrivacyOnly = async (on: boolean) => {
    setBusyId(ownDeviceId);
    try {
      await setOwnPrivacyOnly(on);
      setPrivacyOnly(on);
    } catch {
      setError(t('settings.deviceModeFailed'));
    } finally {
      setBusyId(null);
    }
  };

  // 941 (Schritt B): Steckbrief je Gerät — Name, Art, App-Version und „zuletzt
  // gesehen" aus dem lokalen Merkbuch. Löst die alte Beschriftung ab, die ohne
  // Namen die letzten acht Zeichen der GERÄTE-ID zeigte (die wird nirgends
  // angezeigt); Geräte ohne Steckbrief heißen jetzt „Gerät 1", „Gerät 2".
  const cards = useMemo(() => {
    const byId = new Map<string, DeviceCard>();
    for (const c of buildDeviceCards(devices.map(d => d.deviceId))) byId.set(c.deviceId, c);
    return byId;
    // cardTick zieht die lokalen Steckbriefe nach einem Umbenennen neu ein.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [devices, cardTick]);
  const deviceLabel = (id: string) => cards.get(id)?.label ?? t('settings.deviceFallbackUnknown');
  const deviceRole = (device: LinkedDevice): string => {
    if (isElectedMain(device)) return t('settings.deviceRoleMain');
    // 851aq: DIESELBE abgeleitete Wahl wie die Auswahl-Karten darunter — sonst
    // stünde oben „Abbild", während die Wahl „Behalten" markiert zeigt.
    const keep = deriveKeepMode(device.cloudDeviceMode, resolveCloudDeviceMode(device)) === 'keep';
    return keep ? t('settings.deviceKeepOptKeep') : t('settings.deviceKeepOptPreview');
  };

  // 4225y: one device — its row in the frame, or its page's open card
  // „Einstellungen" (today's content, only rearranged).
  const renderDevice = (device: LinkedDevice, as: 'row' | 'page') => {
                const isOwn = device.deviceId === ownDeviceId;
                const isRenaming = renamingId === device.deviceId;
                const busy = busyId === device.deviceId;
                const mode = resolveCloudDeviceMode(device);
                const isStorage = mode === 'storage';
                // 851aq: die EINE Wahl — aus beiden alten Achsen abgeleitet, damit
                // bestehende Einstellungen sauber überführt werden (im Zweifel behalten).
                const keepMode: DeviceKeepMode = deriveKeepMode(device.cloudDeviceMode, mode);
                const card = cards.get(device.deviceId);
                const label = card?.label ?? t('settings.deviceFallbackUnknown');
                const isMain = isElectedMain(device);
                const tone: "teal" | "blue" | "indigo" = isMain ? "teal" : device.online ? "blue" : "indigo";
                // Schlüssel-Art kurz für die Status-Beschreibung.
                const keyKind = device.keyMaterial === 'hardware-webauthn' || device.keyMaterial === 'hardware-android' || device.hasAttestation
                  ? t('settings.deviceKeyHardware')
                  : t('settings.deviceKeySoftware');
                // 941 (Schritt B): „jetzt online" kommt live aus der Anwesenheit,
                // sonst „zuletzt gesehen" aus dem EIGENEN Merkbuch — es gibt
                // bewusst keinen Online-Verlauf auf dem Server. Kennt dieses
                // Gerät jenes noch nicht, steht dort nichts.
                const seen = formatDeviceLastSeen(card?.lastSeenAt ?? null, t, i18n.language);
                const statusLine = [
                  device.online
                    ? t('settings.deviceOnline')
                    : seen ? t('settings.deviceLastSeen', { when: seen }) : null,
                  card?.art,
                  card?.appVersion ? t('settings.deviceAppVersion', { version: card.appVersion }) : null,
                  keyKind,
                  isOwn ? t('settings.deviceThisChip') : null,
                  isMain ? t('settings.deviceRoleMain') : null,
                ].filter(Boolean).join(' · ');

    if (as === 'row') {
      const rowLine = [
        device.online ? t('settings.deviceOnline') : seen ? t('settings.deviceLastSeen', { when: seen }) : null,
        card?.art,
        card?.appVersion ? t('settings.deviceAppVersion', { version: card.appVersion }) : null,
        isOwn ? t('settings.deviceThisChip') : null,
        isMain ? t('settings.deviceRoleMain') : null,
      ].filter(Boolean).join(' · ');
      return (
        <li key={device.deviceId}>
          <button
            type="button"
            onClick={() => setDeviceView(device.deviceId)}
            aria-label={t('settings.deviceOpenAria', { device: label })}
            className="w-full flex items-center gap-3 p-3 text-start min-h-[56px] hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
          >
            <SectionTile icon={deviceKindIcon(card?.kind)} tone={tone} />
            <div className="flex-1 min-w-0">
              <div className="font-medium text-fg truncate">{label}</div>
              <div className="text-xs text-fg-muted truncate">{rowLine}</div>
            </div>
            <ChevronRight size={18} className="text-fg-muted shrink-0 rtl-mirror" aria-hidden="true" />
          </button>
        </li>
      );
    }
    return (
                    <div className="space-y-3">
                      {/* Rolle + Online-Status + Schlüssel-Art */}
                      <StatusCard
                        tone={device.online ? "accent" : "neutral"}
                        icon={isMain ? <Star size={20} aria-hidden="true" /> : isStorage ? <HardDrive size={20} aria-hidden="true" /> : <CloudOff size={20} aria-hidden="true" />}
                        title={deviceRole(device)}
                        description={statusLine}
                      />

                      {/* Umbenennen — Eingabefeld-Baustein (0.1.37), nur
                          ein-/ausgeblendet. */}
                      {isRenaming ? (
                        <div className="flex items-center gap-2">
                          <TextField
                            className="flex-1 min-w-0"
                            value={renameValue}
                            onChange={setRenameValue}
                            maxLength={80}
                            autoFocus
                            ariaLabel={t('settings.deviceRenameLabel')}
                            size="sm"
                            // Enter saves like the check button, Escape cancels
                            // like the cross. Neither key may travel on to the
                            // section header or a screen-wide handler.
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                                e.preventDefault();
                                e.stopPropagation();
                                if (!busy) commitRename(device);
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                e.stopPropagation();
                                setRenamingId(null);
                              }
                            }}
                          />
                          <Button size="icon" onClick={() => commitRename(device)} disabled={busy} aria-label={t('common.save')}>
                            <Check size={16} aria-hidden="true" />
                          </Button>
                          <Button variant="secondary" size="icon" onClick={() => setRenamingId(null)} aria-label={t('common.cancel')}>
                            <X size={16} aria-hidden="true" />
                          </Button>
                        </div>
                      ) : (
                        <SettingsCard padding="none" className="divide-y divide-line">
                          <ActionRow
                            icon={<Edit2 size={16} aria-hidden="true" />}
                            title={t('settings.deviceRenameLabel')}
                            subtitle={label}
                            actionLabel={t('common.edit')}
                            actionAriaLabel={t('settings.deviceRenameAria', { device: label })}
                            onAction={() => startRename(device)}
                          />
                        </SettingsCard>
                      )}

                      {/* 851aq: DIE EINE Wahl je Gerät — behalten / nur Vorschau.
                          Sie treibt Wolke UND Nest zusammen (device-keep-mode.ts);
                          vorher stellte der Nutzer dieselbe Frage an zwei Stellen.
                          Die Auswahl öffnet die Bestätigung (Umstellen räumt Platz). */}
                      {/* 1131l: Der `isSeparated`-Riegel BLEIBT hier — anders als
                          bei den zwei Schaltern darunter. Die Wahl geht über
                          `POST /identity/cloud-device-mode`, und der Server weist
                          ein abgespaltenes Profil dort ab (`isLinkedUnderEudi`
                          filtert `is_separated = 0`). Offen gelassen wäre sie ein
                          Knopf, der still nichts tut. */}
                      <RadioCardGroup<DeviceKeepMode>
                        ariaLabel={t('settings.deviceKeepChoiceAria', { device: label })}
                        value={keepMode}
                        disabled={busy || device.isSeparated}
                        onChange={(next) => requestCloudModeChange(device, next === 'keep' ? 'storage' : 'mirror')}
                        options={[
                          {
                            value: 'keep',
                            label: t('settings.deviceKeepOptKeep'),
                            description: t('settings.deviceKeepOptKeepDesc'),
                            icon: <HardDrive size={18} aria-hidden="true" />,
                          },
                          {
                            value: 'preview',
                            label: t('settings.deviceKeepOptPreview'),
                            description: t('settings.deviceKeepOptPreviewDesc'),
                            icon: <CloudOff size={18} aria-hidden="true" />,
                          },
                        ]}
                      />

                      {/* 940: Erlaubnis zum Vorschau-Ersatz. Aras: „Es ist nicht
                          unser Problem, für jemanden aufzuräumen … dafür hätte ich
                          lieber einen Schalter, der uns die Erlaubnis gibt."
                          Ohne diesen Schalter ersetzt die App KEIN vorhandenes
                          Original durch eine Vorschau — auf keinem Gerät, auch
                          nicht bei „nur Vorschau" und auch nicht am Speicher-Limit.
                          Nur am eigenen Gerät: die Erlaubnis liegt geräte-lokal
                          (kein Server-Feld), jedes Gerät wird einzeln gefragt. */}
                      {isOwn && (
                        <SettingRow
                          title={t('settings.deviceReduceConsentTitle')}
                          description={t('settings.deviceReduceConsentDesc')}
                          checked={reduceConsent}
                          onChange={toggleReduceConsent}
                          // 1131l: KEIN `isSeparated`-Riegel. Die Erlaubnis liegt
                          // geräte-lokal (kein Server-Feld) — ein abgespaltenes
                          // Profil entscheidet sie für sein eigenes Gerät selbst.
                          // Solange die Liste roh gefiltert war, konnte seine eigene
                          // Zeile gar nicht darin stehen; jetzt steht sie drin und
                          // der Riegel hätte sie stumm ausgesperrt.
                          disabled={busy}
                        />
                      )}

                      {/* Privatsphäre — bewusst ZURÜCKTRETEND (Aras: „zu viel
                          Einstellungen"), nicht als zweiter gleichrangiger Schalter.
                          Nur am eigenen Gerät (nur dieses kann es für sich setzen)
                          und nur sinnvoll, solange es überhaupt behält. */}
                      {isOwn && (keepMode === 'keep' || privacyOnly) && (
                        <SettingRow
                          title={t('settings.devicePrivacyOnlyTitle')}
                          description={t('settings.devicePrivacyOnlyDesc')}
                          checked={privacyOnly}
                          onChange={(v) => { void togglePrivacyOnly(v); }}
                          // 1131l: wie oben — die Wahl wirkt nur lokal (Nest-Wahl
                          // dieses Geräts), kein Server ist beteiligt.
                          disabled={busy}
                        />
                      )}

                      {/* Aktionen — EIN Weg (1029i). „Als verloren melden" ist
                          entfallen: seit dem Sperr-Umbau (1029) lief sie durch
                          exakt denselben Ablauf wie das Entfernen, und ein
                          Unterschied, den die Oberfläche behauptet und die App
                          nicht einlöst, gehört weg (Aras 1018n: „uns ist es egal
                          ob es geklaut ist oder nicht").
                          Das WORT bleibt, nur nicht als eigener Knopf: der
                          Untertitel nennt den Verlust-Fall, damit ihn im Ernstfall
                          noch findet, wer nach „verloren" sucht und nicht nach
                          „entfernen". Beim eigenen Gerät steht dort stattdessen,
                          was hier wirklich passiert (Konto verlassen + leeren).
                          Beide Untertitel bleiben KURZ — `ActionRow` schneidet
                          die Zeile ab (`truncate`), und ein abgeschnittener
                          Hinweis hilft genau dem nicht, für den er da ist.
                          Das Hauptgerät wählt die App automatisch (ältestes
                          Personen-Gerät), kein Schalter. */}
                      {/* 1159: Fern-Stilllegung — Aras (1108c): „was ist wenn ich
                          das da offen irgendwo gelassen habe und jetzt fummelt da
                          jemand einfach dran?" In einer EIGENEN Karte über dem
                          Entfernen, nicht als zweite Zeile daneben: im Ernstfall
                          greift sonst jemand zum falschen Knopf, und die beiden
                          Aktionen sind nicht umkehrbar gleich (das eine macht zu,
                          das andere wirft hinaus).
                          Nur für ANDERE Geräte: das eigene legt man vor Ort mit
                          dem Notknopf still (2.7.6) — der braucht kein Netz und
                          keinen Server. */}
                      {!isOwn && (
                        <SettingsCard padding="none" className="mb-2">
                          <ActionRow
                            icon={<PowerOff size={16} aria-hidden="true" />}
                            // `accent`, NICHT `danger`: das Entfernen daneben ist
                            // rot, und genau davon soll sich diese Zeile
                            // unterscheiden — sie macht zu, sie wirft nichts weg.
                            // Einen `warning`-Ton kennt der Baustein nicht, und
                            // einen neuen erfindet ein einzelner Bildschirm nicht
                            // (P3).
                            iconTone="accent"
                            title={t('settings.deviceSuspendRow')}
                            subtitle={t('settings.deviceSuspendSubtitle')}
                            actionLabel={t('settings.deviceSuspend')}
                            actionAriaLabel={t('settings.deviceSuspendAria', { device: label })}
                            onAction={() => setSuspendTarget(device.deviceId)}
                            // P14: Ein „geht nicht" ohne Grund ist keine Antwort.
                            // Ohne EUDI-Nachweis gäbe es keinen Weg zurück — das
                            // steht dort, samt dem, was der Mensch dagegen tun
                            // kann (den Nachweis in der Konto-Rettung einrichten).
                            disabled={busy || !trusted || !eudiProof}
                            disabledHint={
                              !trusted
                                ? deviceLockedHint(t)
                                : !eudiProof
                                  ? t('settings.deviceSuspendNeedsProof')
                                  : undefined
                            }
                          />
                        </SettingsCard>
                      )}

                      <SettingsCard padding="none" className="divide-y divide-line">
                        <ActionRow
                          icon={<Trash2 size={16} aria-hidden="true" />}
                          iconTone="danger"
                          title={t('settings.deviceRemoveRow')}
                          subtitle={isOwn
                            ? t('settings.deviceRemoveOwnSubtitle')
                            : t('settings.deviceRemoveSubtitle')}
                          actionLabel={t('settings.deviceRemove')}
                          actionVariant="danger"
                          actionAriaLabel={t('settings.deviceRemoveAria', { device: label })}
                          onAction={() => setRemoveTarget(device.deviceId)}
                          disabled={busy || !trusted}
                          disabledHint={!trusted ? deviceLockedHint(t) : undefined}
                        />
                      </SettingsCard>
                    </div>
    );
  };

  const viewedDevice = deviceView ? devices.find((d) => d.deviceId === deviceView) ?? null : null;
  const header = (
    <AppHeader
      title={viewedDevice ? deviceLabel(viewedDevice.deviceId) : t('settings.cloudDevicesTitle')}
      titleIcon={viewedDevice
        ? (() => { const Icon = deviceKindIcon(cards.get(viewedDevice.deviceId)?.kind); return <Icon size={20} className="text-icon-teal" aria-hidden="true" />; })()
        : <MonitorSmartphone size={20} className="text-icon-teal" aria-hidden="true" />}
      onBack={viewedDevice ? () => setDeviceView(null) : onBack}
      onOpenProfile={onOpenProfile}
      onOpenQRCode={onOpenQRCode}
      onOpenSettings={onOpenSettings}
      onOpenHelp={onOpenHelp}
      actions={[
        { id: 'refresh', label: t('common.refresh'), icon: RefreshCw, onClick: refresh },
      ]}
    />
  );

  if (!eudi) {
    return (
      <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
        {header}
        <div className="flex-1 overflow-y-auto p-4">
          <div className="max-w-lg mx-auto">
            <NoticeBox tone="info" icon={<Info size={20} aria-hidden="true" />} className="p-5">
              {t('settings.devicesNoEudi')}
            </NoticeBox>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      {header}
      <div className="flex-1 overflow-y-auto p-4">
        <div className="max-w-lg mx-auto space-y-6">
          {viewedDevice ? (
            // 4225y: the device's own page — ONE open card „Einstellungen" with
            // today's content; on this device also the capture switches
            // (designer 4225ae: they are per device).
            <section aria-labelledby="device-page-settings" className="bg-surface rounded-2xl border border-line p-4 space-y-3">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg shrink-0 bg-icon-amber-soft text-icon-amber">
                  <SlidersHorizontal size={20} aria-hidden="true" />
                </div>
                <h2 id="device-page-settings" className="text-sm font-medium text-fg">{t('cloud.nestPage.settings')}</h2>
              </div>
              {renderDevice(viewedDevice, 'page')}
              {viewedDevice.deviceId === ownDeviceId && isTauri() && (
                <div className="space-y-3 border-t border-line pt-3">
                  {(['photos', 'videos', 'documents'] as const).map((area) => (
                    <NestCaptureControls
                      key={area}
                      t={t}
                      area={area}
                      areaName={t(area === 'photos' ? 'cloud.nestPage.rowPhotos' : area === 'videos' ? 'cloud.nestPage.rowVideos' : 'cloud.nestPage.rowDocuments')}
                      ownDeviceId={ownDeviceId}
                      part="switch"
                    />
                  ))}
                </div>
              )}
            </section>
          ) : (
          <>

          {/* 593a: Auf unbestätigtem Gerät — Hinweis + Weg zur Bestätigung. */}
          <DeviceConfirmBanner />

          {/* 1131b (S6): Dieses Gerät steht selbst nicht in der Liste darunter.
              Die Liste zeigt die Server-Antwort unverändert und bemerkte das
              eigene Fehlen nicht — das war der stille Zustandswechsel. Ton
              „warning", nicht „danger": nichts ist kaputt und nichts gesperrt,
              die App läuft weiter. Weg zurück ist der Code dieses Geräts in
              der Karte „Gerät verbinden" (1349f — vorher die eigene Karte
              „Dieses Gerät neu koppeln"). */}
          {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Meldung beim Erscheinen stumm. */}
          <LiveRegion tone="polite">
            {unlisted && (
              <StatusCard
                tone="warning"
                icon={<UserX size={20} aria-hidden="true" />}
                title={t('settings.deviceUnlistedTitle')}
                description={t('settings.deviceUnlistedDesc')}
                action={
                  <Button size="sm" variant="secondary" onClick={() => setShowCodeSignal((v) => v + 1)}>
                    {t('settings.deviceUnlistedRelink')}
                  </Button>
                }
              />
            )}
          </LiveRegion>

          {/* 662p: Abgleich-Ausfall — die Geräte treffen sich, können sich aber
              nicht mehr entschlüsseln (Konto-Geheimnis passt nicht). Dauer-
              Warnung mit direktem Weg an den Code dieses Geräts (1349f). */}
          {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Meldung beim Erscheinen stumm. */}
          <LiveRegion tone="assertive">
            {syncBroken && (
              <StatusCard
                tone="danger"
                icon={<AlertTriangle size={20} aria-hidden="true" />}
                title={t('settings.deviceSyncBrokenTitle')}
                description={t('settings.deviceSyncBrokenDesc')}
                action={
                  <Button size="sm" variant="danger" onClick={() => setShowCodeSignal((v) => v + 1)}>
                    {t('settings.deviceSyncBrokenAction')}
                  </Button>
                }
              />
            )}
          </LiveRegion>

          {/* 4225y: the box „Automatischer Abgleich" is gone (sheet Nest-Wolke-4225). */}

          {/* 1843r: Die eine Zeile über der Fingerabdruck-Abfrage beim Entfernen —
              die Abfrage selbst (System bzw. Browser) nennt keinen Grund. */}
          <LiveRegion tone="polite">
            {certPromptOpen && (
              <NoticeBox tone="info" icon={<Fingerprint size={20} aria-hidden="true" />} className="text-sm">
                {t('settings.deviceRemoveCertLine')}
              </NoticeBox>
            )}
            {nestPromptOpen && (
              <NoticeBox tone="info" icon={<Fingerprint size={20} aria-hidden="true" />} className="text-sm">
                {t('settings.deviceRemoveNestLine')}
              </NoticeBox>
            )}
          </LiveRegion>

          {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Meldung beim Erscheinen stumm. */}
          <LiveRegion tone="assertive">
            {error && <NoticeBox tone="danger" className="text-sm">{error}</NoticeBox>}
          </LiveRegion>

          {/* 2949al: the Nest did not take the new key while removing. The
              button sits right under it; on success the notice turns. */}
          <LiveRegion tone="polite">
            {nestPending && (nestPending.done ? (
              <StatusCard
                tone="accent"
                icon={<Check size={20} aria-hidden="true" />}
                title={t('settings.deviceRemoveNestDone')}
              />
            ) : (
              <StatusCard
                tone="danger"
                icon={<AlertTriangle size={20} aria-hidden="true" />}
                title={t('settings.deviceRemoveNestPendingTitle')}
                description={nestPending.notOwn
                  ? t('settings.nestKeyNotOwn')
                  : t('settings.deviceRemoveNestPendingBody', { name: nestPending.name })}
              />
            ))}
          </LiveRegion>
          {nestPending && !nestPending.done && !nestPending.notOwn && (
            <div className="space-y-1">
              <Button variant="primary" size="sm" onClick={retryNestHandover} disabled={nestHanding}>
                {nestHanding ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : null}
                {t('settings.nestKeyHandOver')}
              </Button>
              <InlineError>{nestPending.result && handoverRefusalKey(nestPending.result) ? t(handoverRefusalKey(nestPending.result)!) : null}</InlineError>
            </div>
          )}

          {/* 1029 (S6): „Hier wurde ein Gerät entfernt." Steht auf ALLEN
              verbleibenden Geräten (die Notiz reist P2P mit, removed-devices.ts),
              nicht nur auf dem, an dem jemand es ausgelöst hat — sonst wäre das
              Verschwinden aus der Liste ein stiller Zustandswechsel. Bleibt
              stehen, bis der Nutzer sie wegklickt, längstens zwei Wochen. */}
          {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Meldung beim Erscheinen stumm. */}
          <LiveRegion tone="polite" className="space-y-6">
            {removedNotes.map((note) => (
              <div key={note.id}>
                <StatusCard
                  tone="warning"
                  icon={<ShieldOff size={20} aria-hidden="true" />}
                  title={t('settings.deviceRemovedNoteTitle', { device: note.name || t('settings.deviceFallbackUnknown') })}
                  description={[
                    // 1843r: nur, wo der Schlüssel-Wechsel wirklich lief.
                    ...(note.keyRotated ? [t('settings.deviceRemovedNoteKeyRotated')] : []),
                    note.lockSignalSent
                      ? t('settings.deviceRemovedNoteDesc')
                      : t('settings.deviceRemovedNoteDescNoSignal'),
                  ].join(' ')}
                  action={
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => dismissRemovedDeviceNote(note.id)}
                      aria-label={t('settings.deviceRemovedNoteDismissAria', { device: note.name || t('settings.deviceFallbackUnknown') })}
                    >
                      {t('settings.deviceRemovedNoteDismiss')}
                    </Button>
                  }
                />
              </div>
            ))}
          </LiveRegion>

          {/* 1531 (S6): „Der Schlüssel-Wechsel steht noch aus." Steht NUR auf dem
              Gerät, an dem entfernt wurde — nur dort liegt die Pendenz, und nur
              dieses Gerät kann den neuen Schlüssel ausliefern. Ein Ziel-Gerät
              kennt seinen eigenen Rückstand nicht (es erfährt von der Rotation
              erst beim Übernehmen); dort etwas anzuzeigen wäre eine Behauptung
              ohne Deckung (S7).

              NICHT wegklickbar, anders als die Notizen darüber: die sind
              Nachrichten über etwas Geschehenes, das hier ist ein LAUFENDER
              Zustand. Es verschwindet, wenn das letzte Gerät quittiert hat — von
              selbst, nicht auf Knopfdruck (S6: kein stilles Herabstufen). */}
          {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Meldung beim Erscheinen stumm. */}
          <LiveRegion tone="polite">
            {rotationPending.length > 0 && (
              <StatusCard
                tone="warning"
                icon={<KeyRound size={20} aria-hidden="true" />}
                title={t('settings.deviceKeyRotationPendingTitle')}
                description={t('settings.deviceKeyRotationPendingDesc', {
                  devices: rotationPending.map(deviceLabel).join(', '),
                })}
              />
            )}
          </LiveRegion>

          {/* 1159 (S6): „Hier wurde ein Gerät stillgelegt." Reist P2P zu den
              eigenen weiteren Geräten. Ton `warning`, nicht `danger`: nichts ist
              kaputt und nichts verloren — das Gerät ist zu, mehr nicht.
              Der Text sagt ausdrücklich, was dieses Gerät NICHT weiß: ob drüben
              schon wieder aufgesperrt wurde. Aufgesperrt wird ohne Netz und ohne
              Server, also erfährt es davon nichts und darf es nicht behaupten
              (S7). */}
          {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Meldung beim Erscheinen stumm. */}
          <LiveRegion tone="polite" className="space-y-6">
            {suspendedNotes.map((note) => (
              <div key={note.id}>
                <StatusCard
                  tone="warning"
                  icon={<PowerOff size={20} aria-hidden="true" />}
                  title={t('settings.deviceSuspendedNoteTitle', { device: note.name || t('settings.deviceFallbackUnknown') })}
                  description={t('settings.deviceSuspendedNoteDesc')}
                  action={
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => dismissSuspendedDeviceNote(note.id)}
                      aria-label={t('settings.deviceSuspendedNoteDismissAria', { device: note.name || t('settings.deviceFallbackUnknown') })}
                    >
                      {t('settings.deviceSuspendedNoteDismiss')}
                    </Button>
                  }
                />
              </div>
            ))}
          </LiveRegion>

          {/* GERÄTE-LISTE — 510q: Struktur A. Jedes Gerät ist eine eigene
              aufklappbare Karte (SectionTile mit dem Symbol der Geraete-Art,
              Ton nach Rolle/Status),
              genau wie die Profile auf der Menschen-Seite. Zugeklappt nur
              Kachel + Name + Pfeil; aufgeklappt Status-Karte, Schalter und
              Aktions-Zeilen aus den kanonischen Bausteinen. */}
          <div className="space-y-2">
          <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2">{t('settings.devicesListTitle')}</h3>
          {/* 4225y (sheet Nest-Wolke-4225.html): ONE frame — a row per device
              (the Nest among them), a tap opens the device's own page; at the
              bottom of the same frame „Gerät verbinden", the three ways only
              after the tap. */}
          <div className="bg-surface rounded-2xl border border-line overflow-hidden">
            {loading ? (
              <div className="flex items-center justify-center py-8 text-fg-muted">
                <Loader2 size={20} className="animate-spin me-2" aria-hidden="true" />
                <span className="text-sm">{t('settings.devicesLoading')}</span>
              </div>
            ) : devices.length === 0 && nestEndpoints.length === 0 ? (
              <p className="text-sm text-fg-muted text-center py-6">{t('settings.devicesEmpty')}</p>
            ) : (
              <ul className="divide-y divide-line">
                {devices.map((device) => renderDevice(device, 'row'))}
                {nestEndpoints.map((ep) => (
                  <NestDeviceRow key={ep.url} endpoint={ep} onOpen={onOpenNest ? () => onOpenNest(ep.url) : undefined} />
                ))}
              </ul>
            )}
            <div className="border-t border-line p-3 space-y-3">
              {connectOpen ? (
                <>
                  <AddDeviceByQrCard t={t} onLinked={refresh} showCodeSignal={cardCodeSignal} bare />
                  <Button variant="ghost" block onClick={() => setConnectOpen(false)}>{t('common.cancel')}</Button>
                </>
              ) : (
                <Button variant="secondary" onClick={() => setConnectOpen(true)}>
                  <Plus size={16} aria-hidden="true" />
                  {t('settings.deviceAddTitle')}
                </Button>
              )}
            </div>
          </div>
          {/* 597am: die Browser-Erweiterungen des Kontos — lesen nur den Tresor. */}
          <VaultDeviceList t={t} language={i18n.language} />
          </div>

          {/* Gerät verbinden — steht bewusst direkt an der Geräte-Liste: wer ein
              Gerät dazunehmen will, sucht es hier. 578 hatte die Karte in die
              Wolke-Einstellung verschoben; dort fand sie niemand mehr, seit 598k
              das Nest ins Wolke-Modul zog und Liste und Hinzufügen dadurch an
              zwei verschiedenen Orten lagen. Nicht erneut dorthin verschieben.

              1349f: Die Karte trägt jetzt BEIDE Richtungen — den Scanner und den
              eigenen Code zum Herzeigen. Darunter stand bis hierher die eigene
              Karte „Dieses Gerät neu koppeln"; sie war das einzige Zuhause des
              Codes und erklärte sich über Reparatur, also klappte sie niemand
              auf, der nur ein zweites Gerät dazunehmen wollte. Ein Gerät hat
              einen Code, und der liegt dort, wo man Geräte verbindet. */}
          {/* 2757 (0.1.72): Was beim Verbinden draußen blieb — die Wahl der
              Neuverbinden-Abfrage handelt davon, was auf DIESES Gerät kommt,
              also steht sie hier und nirgendwo sonst. Direkt unter der Liste:
              erst die Liste darüber macht „die anderen Geräte" konkret. Steht
              nur, solange die Wahl etwas festhält. */}
          <HeldBackCard
            t={t}
            siblingsOnline={devices
              .filter((d) => d.deviceId !== ownDeviceId && d.online)
              .map((d) => deviceLabel(d.deviceId))}
          />

          {/* 4225y: „Dein Nest" left this page — the Nest has its own page in
              the Wolke (4225w), Konto-Rettung lies under „Was im Nest liegt",
              the capture switches on this device's own page, „In mein Nest
              legen" on the Fotos / Videos / Dokumente pages (designer 4225ae).
              Tempo (524z/579) and Vorrang (894, 0.36) are ONE card now. */}
          <CollapsibleSection
            variant="card"
            title={t('settings.transferCardTitle')}
            subtitle={t('settings.transferCardSubtitle')}
            leading={<SectionTile icon={Gauge} tone="cyan" />}
            isOpen={openSection === 'transfer'}
            onToggle={() => toggleSection('transfer')}
          >
            <div className="p-3 space-y-4">
              <p className="text-sm font-medium text-fg">{t('cloud.transfer.cardTitle')}</p>
              <TransferRateBody t={t} />
              <div className="border-t border-line" />
              <p className="text-sm font-medium text-fg">{t('settings.transfer.priorityTitle')}</p>
              <TransferPriorityBody kinds={["sicherung", "nest"]} />
            </div>
          </CollapsibleSection>

          </>
          )}
        </div>
      </div>

      {/* Dauer-Sicherung-Modus-Wechsel — Bestätigung */}
      <CenteredAlertDialog
        open={cloudModeTarget !== null}
        onOpenChange={(next) => { if (next) return; if (busyId === cloudModeTarget?.id) return; setCloudModeTarget(null); }}
      >
        <div className="flex justify-center mb-4">
          <div className="bg-accent-soft p-4 rounded-2xl">
            {cloudModeTarget?.nextMode === 'storage' ? <HardDrive size={32} className="text-accent" aria-hidden="true" /> : <CloudOff size={32} className="text-accent" aria-hidden="true" />}
          </div>
        </div>
        {(() => {
          const target2 = cloudModeTarget;
          // 1171: Der Name kommt aus dem Steckbrief, wie in der Liste darüber —
          // nicht mehr aus der Registry. Seit 941 erfährt der Server den Namen
          // gar nicht mehr; sein `device_name` ist der Stand vom Verknüpfen und
          // steht seit 1171 auch fest (nur das Gerät selbst kann ihn setzen). Der
          // Dialog nannte damit als Einziger einen möglicherweise anderen Namen
          // als die Zeile, auf die der Nutzer gerade getippt hat.
          const label = target2 ? deviceLabel(target2.id) : '';
          const busy = busyId === target2?.id;
          const toStorage = target2?.nextMode === 'storage';
          return (
            <>
              <AlertDialogTitle className="text-lg font-bold text-fg text-center mb-2">{toStorage ? t('settings.deviceStorageConfirmTitleOn') : t('settings.deviceStorageConfirmTitleOff')}</AlertDialogTitle>
              <AlertDialogDescription className="text-sm text-fg-muted text-center leading-relaxed mb-6">{toStorage ? t('settings.deviceStorageConfirmBodyOn', { device: label }) : t('settings.deviceStorageConfirmBodyOff', { device: label })}</AlertDialogDescription>
              {/* Bestätigen ist die Haupt-Aktion des Dialogs, Abbrechen die
                  Gegenwahl daneben (0.1.7/0.1.8) — beide aus dem Knopf-Baustein,
                  vorher die Flächen von Hand. */}
              <div className="flex flex-col gap-2">
                <Button variant="primary" size="lg" block onClick={confirmCloudModeChange} disabled={busy}>
                  {busy && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                  {toStorage ? t('settings.deviceStorageConfirmBtnOn') : t('settings.deviceStorageConfirmBtnOff')}
                </Button>
                <AlertDialogCancel asChild>
                  <Button variant="secondary" size="lg" block disabled={busy}>{t('common.cancel')}</Button>
                </AlertDialogCancel>
              </div>
            </>
          );
        })()}
      </CenteredAlertDialog>

      {/* 1159: Stilllegen — Bestätigung. KEIN `ConfirmDialog`, sondern der
          Alarm-Dialog: hier steht nicht nur eine Frage, sondern der Wert, den man
          gleich braucht. Dieselbe Bauform wie der Notknopf (2.7.6), der sein
          Entsperr-Geheimnis im Bestätigungs-Dialog zeigt — aus demselben Grund:
          danach kommt man an dieses Gerät hier so bald nicht wieder heran.
          Kein Abtipp-Zwang: wer stilllegt, hat es eilig, und nachschlagen kann
          man den Nachweis jederzeit in der Konto-Rettung. */}
      <CenteredAlertDialog
        open={suspendTarget !== null}
        onOpenChange={(next) => { if (next) return; if (busyId === suspendTarget) return; setSuspendTarget(null); }}
      >
        {(() => {
          const std = devices.find(d => d.deviceId === suspendTarget);
          const label = suspendTarget ? deviceLabel(suspendTarget) : '';
          const busy = busyId === suspendTarget;
          return (
            <>
              <div className="flex justify-center mb-4">
                <div className="bg-warning-soft p-4 rounded-2xl"><PowerOff size={32} className="text-warning" aria-hidden="true" /></div>
              </div>
              <AlertDialogTitle className="text-lg font-bold text-fg text-center mb-2">
                {t('settings.deviceSuspendConfirmTitle')}
              </AlertDialogTitle>
              {/* Was passiert — samt der ehrlichen Ansage fürs ausgeschaltete
                  Ziel („passiert beim nächsten Einschalten", gleiche Zusage wie
                  beim Entfernen). */}
              <AlertDialogDescription className="text-sm text-fg-muted text-center leading-relaxed mb-4">
                {t('settings.deviceSuspendConfirmBody', { device: label })}
              </AlertDialogDescription>
              {/* Der Nachweis, mit dem drüben wieder aufgesperrt wird. Er steht
                  hier, WEIL es die einzige Tür ist (Aras 1108h) — wer ihn nicht
                  hat, kommt an das Gerät nicht mehr heran. `select-all` +
                  Vierer-Gruppen wie überall, damit er sich abschreiben lässt. */}
              <p className="text-xs text-fg-muted text-center mb-1">
                {proofIsNew
                  ? t('settings.deviceSuspendProofIntroNew')
                  : t('settings.deviceSuspendProofIntro')}
              </p>
              <p className="font-mono text-sm text-fg text-center select-all bg-surface-2 border border-line rounded-xl py-3 px-2 mb-3 break-all">
                {eudiProof ? formatEudiProofValue(eudiProof.value, eudiProof.source) : ''}
              </p>
              {/* Ehrliche Grenze (S7) — genau so weit wie bei 2.7.11, nicht weiter. */}
              <p className="text-xs text-fg-muted text-center leading-relaxed mb-4">
                {t('settings.deviceSuspendConfirmHint')}
              </p>
              <div className="flex flex-col gap-2">
                <Button
                  variant="primary"
                  size="lg"
                  block
                  disabled={busy || !eudiProof}
                  onClick={() => { if (std) void suspendDevice(std); }}
                >
                  {busy && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                  {t('settings.deviceSuspendConfirmBtn')}
                </Button>
                <AlertDialogCancel asChild>
                  <Button variant="secondary" size="lg" block disabled={busy}>{t('common.cancel')}</Button>
                </AlertDialogCancel>
              </div>
            </>
          );
        })()}
      </CenteredAlertDialog>

      {/* Gerät entfernen — Bestätigung. Kanonischer ConfirmDialog (destructive):
          zustands-gesteuert, passt zur ActionRow. Die Beschreibung nennt die
          Konsequenz (eigenes Gerät vs. anderes Gerät).
          1029: Beim EIGENEN Gerät ist das nur die erste Stufe — danach kommt die
          Entsperr-Bestätigung unten, und erst die leert wirklich. */}
      {(() => {
        const td = devices.find(d => d.deviceId === removeTarget);
        const isOwn = removeTarget === ownDeviceId;
        const busy = busyId === removeTarget;
        return (
          // delete-confirm-ok: eigenes Gerät: die Entsperr-Bestätigung danach IST die zweite Stufe
          <ConfirmDialog
            open={removeTarget !== null}
            onOpenChange={(next) => { if (next) return; if (busy) return; setRemoveTarget(null); }}
            title={t('settings.deviceRemoveConfirmTitle')}
            // 2941j: Zugangsdaten eines eigenen Cloud-Anbieters bleiben auf dem
            // entfernten Gerät liegen (gelöscht wird dort nichts) — dann steht
            // dazu, was dagegen hilft.
            description={isOwn
              ? t('settings.deviceRemoveConfirmOwn')
              : t('settings.deviceRemoveConfirmOther', { device: td ? deviceLabel(td.deviceId) : '' })
                + (removeTarget !== null && hasProviderAccounts() ? ` ${t('settings.deviceRemoveProviderNote')}` : '')}
            // 1029: Beim eigenen Gerät öffnet dieser Knopf nur die
            // Entsperr-Bestätigung — geleert wird hier noch nichts, und das
            // steht auch drauf („Weiter") statt eines Knopfes, der so aussieht,
            // als wäre danach alles weg.
            confirmLabel={isOwn ? t('settings.deviceRemoveSelfNext') : t('settings.deviceRemove')}
            cancelLabel={t('common.cancel')}
            // 3276: Beim eigenen Gerät IST die Entsperr-Bestätigung die zweite
            // Stufe — eine dritte davor wäre keine Sicherung, nur ein Tipp mehr.
            variant={isOwn ? 'destructive' : 'delete'}
            busy={busy}
            onConfirm={() => { if (td) removeDevice(td); setRemoveTarget(null); }}
          />
        );
      })()}

      {/* 3510bz: a house would not move — the person may remove anyway, told
          what that means. A lost phone must never stay linked because of it. */}
      {/* delete-confirm-ok: the first stage was „Gerät entfernen" above; this is the second. */}
      <ConfirmDialog
        open={forceRemove !== null}
        onOpenChange={(next) => { if (!next && busyId === null) setForceRemove(null); }}
        title={t('settings.deviceRemoveForceTitle')}
        description={forceRemove
          ? t('settings.deviceRemoveForceBody', { houses: forceRemove.houses.join(', '), device: deviceLabel(forceRemove.device.deviceId) })
          : ''}
        confirmLabel={t('settings.deviceRemoveForceConfirm')}
        cancelLabel={t('common.cancel')}
        variant="destructive"
        busy={busyId !== null}
        onConfirm={() => { const f = forceRemove; setForceRemove(null); if (f) void removeOtherDevice(f.device, { removeAnyway: true }); }}
      />

      {/* 1029: Entsperr-Bestätigung vor dem Leeren des eigenen Geräts. Aras
          (1018n): „Bestätigung durch EUDI zum Löschen. Nicht einfach alles
          löschen wenn es nur gedrückt wird." Den Auftrag löst seit 1061 der
          Entsperr-Wert ein, nicht mehr der Anker — was der Satz verlangt (ein
          Wert, den nur der Halter hat), leistet er unverändert. Kein
          Ablauf-Timer, kein „wenn du nicht widersprichst" — es braucht ein
          ausdrückliches Ja (S10), und zwar eines, das nur der Halter dieses
          Werts geben kann.
          Bausteine: CenteredAlertDialog + TextField + Button (0 App Module.md),
          derselbe Weg wie im Sperrbildschirm. */}
      {/* delete-confirm-ok: zweite Stufe zum eigenen Gerät, mit Entsperr-Wert statt Knopf-Tausch */}
      <CenteredAlertDialog
        open={selfRemoveConfirm}
        onOpenChange={(next) => { if (next) return; if (busyId === ownDeviceId) return; setSelfRemoveConfirm(false); }}
      >
        <div className="flex justify-center mb-4">
          <div className="bg-danger-soft p-4 rounded-2xl"><Trash2 size={32} className="text-danger" aria-hidden="true" /></div>
        </div>
        <AlertDialogTitle className="text-lg font-bold text-fg text-center mb-2">
          {t('settings.deviceSelfRemoveUnlockTitle')}
        </AlertDialogTitle>
        <AlertDialogDescription className="text-sm text-fg-muted text-center leading-relaxed mb-2">
          {t('settings.deviceSelfRemoveUnlockBody')}
        </AlertDialogDescription>
        {/* Ehrlich, was die Bestätigung leistet — und was nicht (S7). */}
        <p className="text-xs text-fg-muted text-center leading-relaxed mb-4">
          {t('settings.deviceSelfRemoveUnlockHint')}
        </p>
        <TextField
          ariaLabel={unlockField}
          value={selfRemoveInput}
          onChange={(v) => { setSelfRemoveInput(v); setSelfRemoveError(null); }}
          placeholder={unlockField}
          error={selfRemoveError ?? undefined}
          charwise
          className="mb-3"
        />
        <div className="flex flex-col gap-2">
          <Button
            variant="danger"
            block
            disabled={!selfRemoveInput.trim() || busyId === ownDeviceId}
            onClick={() => { void confirmSelfRemoveByUnlock(); }}
          >
            {busyId === ownDeviceId && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
            {t('settings.deviceSelfRemoveUnlockConfirm')}
          </Button>
          <AlertDialogCancel asChild>
            <Button variant="secondary" disabled={busyId === ownDeviceId} className="border border-line" block>
              {t('common.cancel')}
            </Button>
          </AlertDialogCancel>
        </div>
      </CenteredAlertDialog>

      {/* 2099b: the one rescue step (A22). Cancelling destroys nothing — the
          device is still in the account at this moment, `unlinkDevice` has not
          run yet. */}
      <RescueBeforeWipeDialog
        open={selfRemoveRescue}
        onProceed={() => { setSelfRemoveRescue(false); void removeOwnDevice(); }}
        onCancel={() => setSelfRemoveRescue(false)}
      />
    </div>
  );
}

/**
 * 4225y: the Nest's row in the device frame — „online · Nest · Version 1.4"
 * (sheet Nest-Wolke-4225), or the reason it does not answer. A tap opens the
 * Nest page (4225w); outside the Wolke (no `onOpen`) it is only a row.
 */
function NestDeviceRow({ endpoint, onOpen }: { endpoint: NestDeviceEndpoint; onOpen?: () => void }) {
  const { t } = useTranslation();
  const { state } = useNestDevice(endpoint.url, false, endpoint);
  // 4225av: „zuletzt vor 2 h" when it does not answer now, like the other device rows.
  const seen = useNestSeen(endpoint.deviceId || (state.kind === 'ok' ? state.settings.deviceId : null));
  // 5740: a place on someone else's Nest is „Nest von {Name}" and has no key to hand over.
  const guest = guestPlaceOf(endpoint);
  const name = guest ? guestNestName(guest, t)
    : state.kind === 'ok' && state.settings.deviceName.trim() ? state.settings.deviceName.trim() : endpoint.url;
  const stateText = state.kind === 'loading' ? t('settings.nestSettingsChecking')
    : state.kind === 'unauthorized' && !guest ? t('settings.nestKeyMissingTitle')
      : state.kind === 'refused' ? t('settings.nestSettingsRefused')
        : state.kind === 'blocked' ? t('settings.nestSettingsBlocked')
          : state.kind === 'notNest' ? t('settings.nestSettingsNotNest') : t('settings.nestSettingsUnreachable');
  const line = state.kind === 'ok'
    ? [t('settings.deviceOnline'), t('settings.deviceArtNest'), state.settings.version ? t('cloud.nestPage.version', { v: state.settings.version }) : null].filter(Boolean).join(' · ')
    : state.kind === 'loading' ? stateText
      : state.kind === 'unreachable'
        ? [nestSeenText(seen, t) ?? stateText, t('settings.deviceArtNest')].join(' · ')
        // A refusal is a problem of its own, not „offline" — it stays named.
        : [stateText, nestSeenText(seen, t)].filter(Boolean).join(' · ');
  const inner = (
    <>
      <SectionTile icon={Server} tone="blue" />
      <div className="flex-1 min-w-0">
        <div className="font-medium text-fg truncate">{name}</div>
        <div className="text-xs text-fg-muted truncate">{line}</div>
      </div>
      {onOpen ? <ChevronRight size={18} className="text-fg-muted shrink-0 rtl-mirror" aria-hidden="true" /> : null}
    </>
  );
  return (
    <li>
      {onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          aria-label={t('cloud.nestPage.openAria', { name })}
          className="w-full flex items-center gap-3 p-3 text-start min-h-[56px] hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
        >
          {inner}
        </button>
      ) : (
        <div className="flex items-center gap-3 p-3 min-h-[56px]">{inner}</div>
      )}
    </li>
  );
}
